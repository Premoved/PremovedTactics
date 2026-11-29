import { Injectable, signal } from '@angular/core';
import { Puzzle, PuzzleRecord, PuzzleRef, puzzleFromRecord } from './puzzle.model';

interface BucketInfo {
	readonly count: number;
	readonly chunks: number;
}

interface PuzzleIndex {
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

const ROOT = 'puzzle-data';
const CACHE_LIMIT = 8;
const ATTEMPTS = 12;

/**
 * Reads the static puzzle set written by tools/build_puzzle_data.py. On the server this becomes an API
 * call; the selection rules stay the same.
 */
@Injectable({ providedIn: 'root' })
export class PuzzleRepository {
	private index: PuzzleIndex | null = null;
	private indexLoading: Promise<PuzzleIndex> | null = null;
	private readonly chunks = new Map<string, Promise<PuzzleRecord[]>>();

	readonly total = signal<number | null>(null);

	/** The lowest and highest puzzle rating in the set (from the index, or its rating bands). */
	readonly ratingBounds = signal<{ min: number; max: number } | null>(null);

	async load(): Promise<PuzzleIndex> {
		if (this.index) return this.index;
		this.indexLoading ??= fetch(`${baseUrl()}${ROOT}/index.json`, { cache: 'no-cache' })
			.then(async (response) => {
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const body = (await response.json()) as PuzzleIndex;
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
		return this.buckets(index, filter).reduce((sum, bucket) => sum + bucket.count, 0);
	}

	/** A random puzzle matching the filter that is not in `exclude`, or null if none could be found. */
	async pick(filter: PuzzleFilter, exclude: ReadonlySet<string>): Promise<Puzzle | null> {
		const index = await this.load();
		const buckets = this.buckets(index, filter);
		const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
		if (total === 0) return null;

		for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
			let roll = Math.random() * total;
			const bucket = buckets.find((candidate) => (roll -= candidate.count) < 0) ?? buckets[buckets.length - 1];
			const ref: PuzzleRef = { length: bucket.length, band: bucket.band, chunk: Math.floor(Math.random() * bucket.chunks) };
			const records = await this.chunk(ref);
			const matching = records.filter(
				(record) =>
					record[3] >= filter.minRating &&
					record[3] <= filter.maxRating &&
					!exclude.has(record[0]),
			);
			if (matching.length) {
				return puzzleFromRecord(matching[Math.floor(Math.random() * matching.length)], ref);
			}
		}
		return null;
	}

	/**
	 * A puzzle saved in History. Rebuilding the puzzle files reshuffles the chunks, so when it is not
	 * in its old chunk the other chunks of the same length and rating band are searched.
	 */
	async byId(ref: PuzzleRef, id: string): Promise<Puzzle | null> {
		const index = await this.load();
		const chunks = index.buckets[String(ref.length)]?.[String(ref.band)]?.chunks ?? 0;
		const order = [ref.chunk, ...Array.from({ length: chunks }, (_, i) => i).filter((i) => i !== ref.chunk)];
		for (const chunk of order) {
			if (chunk >= chunks) continue;
			const at: PuzzleRef = { ...ref, chunk };
			const record = (await this.chunk(at)).find((candidate) => candidate[0] === id);
			if (record) return puzzleFromRecord(record, at);
		}
		return null;
	}

	private buckets(index: PuzzleIndex, filter: PuzzleFilter) {
		const out: { length: number; band: number; count: number; chunks: number }[] = [];
		const lowBand = Math.floor(filter.minRating / 100);
		const highBand = Math.floor(filter.maxRating / 100);
		for (const length of filter.lengths) {
			const bands = index.buckets[String(length)] ?? {};
			for (const [band, info] of Object.entries(bands)) {
				const value = Number(band);
				if (value >= lowBand && value <= highBand && info.count > 0) {
					out.push({ length, band: value, count: info.count, chunks: info.chunks });
				}
			}
		}
		return out;
	}

	private chunk(ref: PuzzleRef): Promise<PuzzleRecord[]> {
		const path = `${ref.length}/${ref.band}/${ref.chunk}`;
		let loading = this.chunks.get(path);
		if (!loading) {
			loading = fetch(`${baseUrl()}${ROOT}/${path}.json`)
				.then((response) => {
					if (!response.ok) throw new Error(`HTTP ${response.status}`);
					return response.json() as Promise<PuzzleRecord[]>;
				})
				.catch((error: unknown) => {
					this.chunks.delete(path);
					throw error;
				});
			this.chunks.set(path, loading);
			if (this.chunks.size > CACHE_LIMIT) {
				const oldest = this.chunks.keys().next().value;
				if (oldest !== undefined) this.chunks.delete(oldest);
			}
		}
		return loading;
	}
}

function baseUrl(): string {
	const base = document.baseURI;
	return base.endsWith('/') ? base : `${base}/`;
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
