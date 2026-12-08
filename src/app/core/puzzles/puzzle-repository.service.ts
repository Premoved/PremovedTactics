import { Injectable, inject, signal } from '@angular/core';
import { NetworkService } from '../offline/network.service';
import { OfflineSetState } from '../offline/offline-set';
import { puzzleDataUrl } from './puzzle-data';
import { Puzzle, PuzzleRecord, PuzzleRef, puzzleFromRecord } from './puzzle.model';
import { LadderService, isLadderRef } from './ladder';

interface BucketInfo {
	readonly count: number;
	readonly chunks: number;
}

export interface PuzzleIndex {
	readonly version: number;
	readonly total: number;
	readonly minRating?: number;
	readonly maxRating?: number;
	readonly chunkSize: number;
	readonly buckets: Readonly<Record<string, Readonly<Record<string, BucketInfo>>>>;
}

export interface PuzzleFilter {
	/** Solution lengths to draw from: 2, 3, 4 and 5 (five moves or more). */
	readonly lengths: readonly number[];
	readonly minRating: number;
	readonly maxRating: number;
}

export const ALL_LENGTHS: readonly number[] = [2, 3, 4, 5];

const CACHE_LIMIT = 8;
const ATTEMPTS = 12;
/** The chunk size before the files were split into chunks of 500; History can still point into those. */
const OLD_CHUNK_SIZE = 5000;

/** A length and rating band to draw from, and the chunk files to draw from in it. */
interface Source {
	readonly length: number;
	readonly band: number;
	/** Puzzles in the chunks below. */
	readonly count: number;
	readonly chunks: readonly number[];
}

/**
 * Reads the static puzzle set written by tools/build_puzzle_data.py. On the server this becomes an API
 * call; the selection rules stay the same. Without a connection, it draws from the puzzles kept for
 * offline use (OfflineStore), when there are any.
 */
@Injectable({ providedIn: 'root' })
export class PuzzleRepository {
	private readonly network = inject(NetworkService);
	private readonly offline = inject(OfflineSetState);
	private readonly ladder = inject(LadderService);

	private index: PuzzleIndex | null = null;
	private indexLoading: Promise<PuzzleIndex> | null = null;
	private readonly chunkFiles = new Map<string, Promise<PuzzleRecord[]>>();

	readonly total = signal<number | null>(null);

	/** The lowest and highest puzzle rating in the set (from the index, or its rating bands). */
	readonly ratingBounds = signal<{ min: number; max: number } | null>(null);

	async load(): Promise<PuzzleIndex> {
		if (this.index) return this.index;
		// Offline, the saved index first: no request that is bound to fail.
		this.indexLoading ??= (!this.network.online() ? this.offline.read<PuzzleIndex>('index') : Promise.resolve(null))
			.then((body) => body ?? fetchJson<PuzzleIndex>(puzzleDataUrl('index'), { cache: 'no-cache' }))
			.catch(async (error: unknown) => {
				const saved = await this.offline.read<PuzzleIndex>('index');
				if (!saved) throw error;
				return saved;
			})
			.then((body) => {
				if (!body || typeof body.buckets !== 'object') throw new Error('not a puzzle index');
				this.index = body;
				this.total.set(body.total);
				this.ratingBounds.set(boundsOf(body));
				return body;
			})
			.catch((error: unknown) => {
				this.indexLoading = null;
				throw error;
			});
		return this.indexLoading;
	}

	/** How many puzzles the filter's lengths and rating range hold (counted by whole rating bands). */
	async count(filter: PuzzleFilter): Promise<number> {
		const index = await this.load();
		return this.sources(index, filter, this.offlineOnly()).reduce((sum, source) => sum + source.count, 0);
	}

	/** A random puzzle matching the filter that is not in `exclude`, or null if none could be found. */
	async pick(filter: PuzzleFilter, exclude: ReadonlySet<string>): Promise<Puzzle | null> {
		const index = await this.load();
		const offline = this.offlineOnly();
		try {
			return await this.pickFrom(this.sources(index, filter, offline), filter, exclude);
		} catch (error) {
			// The connection dropped without the browser noticing: the saved puzzles, if any.
			if (offline || !this.offline.current()?.puzzles) throw error;
			return this.pickFrom(this.sources(index, filter, true), filter, exclude);
		}
	}

	/**
	 * A puzzle saved in History. Rebuilding the puzzle files reshuffles the chunks, so when it is not
	 * in its old chunk the other chunks of the same length and rating band are searched. Attempts from
	 * before the split into smaller chunks point to a chunk of 5000, which is now the next ten chunks.
	 */
	async byId(ref: PuzzleRef, id: string): Promise<Puzzle | null> {
		// The weekly ladder's puzzles are not in puzzle-data: each is read from its own week.
		if (isLadderRef(ref)) return this.ladder.puzzleById(ref, id);
		const index = await this.load();
		const chunks = index.buckets[String(ref.length)]?.[String(ref.band)]?.chunks ?? 0;
		const split = Math.max(1, Math.floor(OLD_CHUNK_SIZE / index.chunkSize));
		const order = [ref.chunk, ...Array.from({ length: split }, (_, i) => ref.chunk * split + i)];
		for (let i = 0; i < chunks; i++) order.push(i);
		const tried = new Set<number>();
		for (const chunk of order) {
			if (chunk >= chunks || tried.has(chunk)) continue;
			tried.add(chunk);
			const at: PuzzleRef = { ...ref, chunk };
			const record = (await this.chunk(at)).find((candidate) => candidate[0] === id);
			if (record) return puzzleFromRecord(record, at);
		}
		return null;
	}

	/** Without a connection and with puzzles saved, only the saved ones can be drawn. */
	private offlineOnly(): boolean {
		return !this.network.online() && !!this.offline.current()?.puzzles;
	}

	private async pickFrom(sources: readonly Source[], filter: PuzzleFilter, exclude: ReadonlySet<string>): Promise<Puzzle | null> {
		const total = sources.reduce((sum, source) => sum + source.count, 0);
		if (total === 0) return null;
		for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
			let roll = Math.random() * total;
			const source = sources.find((candidate) => (roll -= candidate.count) < 0) ?? sources[sources.length - 1];
			const chunk = source.chunks[Math.floor(Math.random() * source.chunks.length)];
			const ref: PuzzleRef = { length: source.length, band: source.band, chunk };
			const records = await this.chunk(ref);
			const matching = records.filter(
				(record) => record[3] >= filter.minRating && record[3] <= filter.maxRating && !exclude.has(record[0]),
			);
			if (matching.length) {
				return puzzleFromRecord(matching[Math.floor(Math.random() * matching.length)], ref);
			}
		}
		return null;
	}

	/** The lengths and rating bands in the filter: every chunk, or only the saved ones. */
	private sources(index: PuzzleIndex, filter: PuzzleFilter, savedOnly: boolean): Source[] {
		const saved = savedOnly ? (this.offline.current()?.chunks ?? {}) : null;
		const out: Source[] = [];
		const lowBand = Math.floor(filter.minRating / 100);
		const highBand = Math.floor(filter.maxRating / 100);
		for (const length of filter.lengths) {
			const bands = index.buckets[String(length)] ?? {};
			for (const [band, info] of Object.entries(bands)) {
				const value = Number(band);
				if (value < lowBand || value > highBand || info.count <= 0) continue;
				if (saved) {
					const chunks = saved[`${length}/${band}`] ?? [];
					const count = chunks.reduce((sum, chunk) => sum + chunkCount(index, info, chunk), 0);
					if (count > 0) out.push({ length, band: value, count, chunks });
				} else {
					out.push({ length, band: value, count: info.count, chunks: Array.from({ length: info.chunks }, (_, i) => i) });
				}
			}
		}
		return out;
	}

	private chunk(ref: PuzzleRef): Promise<PuzzleRecord[]> {
		const path = `${ref.length}/${ref.band}/${ref.chunk}`;
		let loading = this.chunkFiles.get(path);
		if (!loading) {
			// Offline, the saved file first: no request that is bound to fail.
			const saved = !this.network.online() ? this.offline.read<PuzzleRecord[]>(path) : Promise.resolve(null);
			loading = saved
				.then((records) => records ?? fetchJson<PuzzleRecord[]>(puzzleDataUrl(path)))
				.catch(async (error: unknown) => {
					const records = await this.offline.read<PuzzleRecord[]>(path);
					if (!records) throw error;
					return records;
				})
				.catch((error: unknown) => {
					this.chunkFiles.delete(path);
					throw error;
				});
			this.chunkFiles.set(path, loading);
			if (this.chunkFiles.size > CACHE_LIMIT) {
				const oldest = this.chunkFiles.keys().next().value;
				if (oldest !== undefined) this.chunkFiles.delete(oldest);
			}
		}
		return loading;
	}
}

/** How many puzzles a chunk file holds: chunkSize, except the last one of its band. */
export function chunkCount(index: PuzzleIndex, info: BucketInfo, chunk: number): number {
	if (chunk < 0 || chunk >= info.chunks) return 0;
	return Math.min(index.chunkSize, info.count - chunk * index.chunkSize);
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, init);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()) as T;
}

function boundsOf(index: PuzzleIndex): { min: number; max: number } {
	if (typeof index.minRating === 'number' && typeof index.maxRating === 'number') {
		return { min: index.minRating, max: index.maxRating };
	}
	const bands = Object.values(index.buckets).flatMap((byBand) =>
		Object.entries(byBand)
			.filter(([, info]) => info.count > 0)
			.map(([band]) => Number(band)),
	);
	return { min: Math.min(...bands) * 100, max: Math.max(...bands) * 100 + 99 };
}
