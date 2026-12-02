import { Injectable, computed, inject, signal } from '@angular/core';
import { storedEngine } from '../engine/engine.store';
import { puzzleDataUrl } from '../puzzles/puzzle-data';
import { PuzzleIndex, PuzzleRepository, chunkCount } from '../puzzles/puzzle-repository.service';
import { NetworkService } from './network.service';
import { OfflineSet, OfflineSetState, PUZZLE_CACHE } from './offline-set';

/** The sizes offered for the app on this device, in MB; 0 keeps no puzzles. */
export const OFFLINE_LIMITS_MB: readonly number[] = [0, 25, 50, 100, 200];
const DEFAULT_LIMIT_MB = 50;
const LIMIT_KEY = 'premovedtactics.offline-limit';

/** The cache the service worker keeps the engine in (public/sw.js). */
const ENGINE_CACHE = 'tactics-engine';
/** The app itself, its pieces, boards and sounds, and the engine: taken from the limit before the puzzles. */
const APP_RESERVE_BYTES = 10_000_000;
/** Measured on the puzzle files: the longer the solution, the longer the line. */
const BYTES_PER_PUZZLE: Readonly<Record<number, number>> = { 2: 175, 3: 189, 4: 205, 5: 219 };
/** The saved puzzles are swapped for new ones once a week, when there is a connection. */
const ROTATE_MS = 7 * 24 * 60 * 60 * 1000;
const PARALLEL = 4;

interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * The installed app on this device: Practice puzzles kept for use without a connection, within the size
 * the player chose, and the install itself. Puzzles are only saved in the installed app, never by the
 * site in a browser tab.
 */
@Injectable({ providedIn: 'root' })
export class OfflineStore {
	private readonly repository = inject(PuzzleRepository);
	private readonly saved = inject(OfflineSetState);
	private readonly network = inject(NetworkService);

	private running = false;
	private again = false;

	readonly limitMb = signal(readLimit());
	/** Running as the installed app (its own window), not in a browser tab. */
	readonly installed = signal(isStandalone());
	/** The browser's install prompt, when it offers one (Chrome and Edge). */
	private readonly prompt = signal<BeforeInstallPromptEvent | null>(null);
	readonly canPrompt = computed(() => this.prompt() !== null);
	/** Safari on iPhone and iPad installs from the Share menu only. */
	readonly ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

	/** Chunk files saved so far out of those to save, while a download runs. */
	readonly progress = signal<{ readonly done: number; readonly total: number } | null>(null);
	readonly set = this.saved.current;
	readonly engineSaved = signal(false);

	init(): void {
		window.addEventListener('beforeinstallprompt', (event) => {
			event.preventDefault();
			this.prompt.set(event as BeforeInstallPromptEvent);
		});
		window.addEventListener('appinstalled', () => this.prompt.set(null));
		window.matchMedia('(display-mode: standalone)').addEventListener('change', () => {
			this.installed.set(isStandalone());
			void this.sync();
		});
		window.addEventListener('online', () => void this.sync());
		void this.checkEngine();
		// After the first puzzle: the download never competes with the page's own start.
		setTimeout(() => void this.sync(), 5000);
	}

	async install(): Promise<void> {
		const event = this.prompt();
		if (!event) return;
		await event.prompt();
		await event.userChoice.catch(() => null);
		this.prompt.set(null);
	}

	setLimit(mb: number): void {
		if (!OFFLINE_LIMITS_MB.includes(mb) || mb === this.limitMb()) return;
		this.limitMb.set(mb);
		try {
			localStorage.setItem(LIMIT_KEY, String(mb));
		} catch {
			// Kept for this visit only.
		}
		void this.sync();
	}

	/** Brings the saved puzzles in line with the limit, the current puzzle files and the weekly swap. */
	async sync(): Promise<void> {
		if (this.running) {
			this.again = true;
			return;
		}
		this.running = true;
		try {
			do {
				this.again = false;
				await this.syncOnce();
			} while (this.again);
		} catch (error) {
			// Offline again, or the storage is full: what was saved so far stays usable.
			console.warn('PremovedTactics: the offline puzzles could not be updated.', error);
		} finally {
			this.running = false;
			this.progress.set(null);
		}
	}

	private async syncOnce(): Promise<void> {
		if (typeof caches === 'undefined') return;
		const limit = this.limitMb();
		if (limit === 0) {
			await this.clear();
			return;
		}
		// A browser tab shares this storage with the installed app: it neither saves nor removes anything.
		if (!this.installed() || !this.network.online()) return;

		const index = await this.repository.load();
		const dataId = dataIdOf(index);
		let current = this.saved.current();
		if (current && current.dataId !== dataId) {
			await this.clear();
			current = null;
		}
		const now = Date.now();
		const rotate = !current || now - current.rotatedAt > ROTATE_MS;
		const rotation = current ? current.rotation + (rotate ? 1 : 0) : 0;
		const rotatedAt = rotate ? now : (current?.rotatedAt ?? now);
		const target = allocate(index, limit * 1_000_000 - APP_RESERVE_BYTES, rotation);

		const cache = await caches.open(PUZZLE_CACHE);
		await cache.put(puzzleDataUrl('index'), new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));

		const chunks: Record<string, number[]> = {};
		for (const [key, list] of Object.entries(current?.chunks ?? {})) chunks[key] = [...list];
		const keys = [...new Set([...Object.keys(chunks), ...Object.keys(target)])].sort();
		const total = keys.reduce((sum, key) => sum + (target[key] ?? []).filter((chunk) => !chunks[key]?.includes(chunk)).length, 0);
		let done = 0;
		if (total) this.progress.set({ done, total });

		const store = () =>
			this.saved.save({
				dataId,
				rotation,
				rotatedAt,
				updatedAt: Date.now(),
				chunks,
				...sizeOf(index, chunks),
			});

		// Band by band, new chunks first and old ones after: the set stays usable, and never grows much past the limit.
		for (const key of keys) {
			const want = target[key] ?? [];
			const have = chunks[key] ?? [];
			const missing = want.filter((chunk) => !have.includes(chunk));
			for (let i = 0; i < missing.length; i += PARALLEL) {
				await Promise.all(
					missing.slice(i, i + PARALLEL).map(async (chunk) => {
						const url = puzzleDataUrl(`${key}/${chunk}`);
						const response = await fetch(url, { cache: 'no-cache' });
						if (!response.ok) throw new Error(`HTTP ${response.status}`);
						await cache.put(url, response);
						(chunks[key] ??= []).push(chunk);
						this.progress.set({ done: ++done, total });
					}),
				);
			}
			for (const chunk of have.filter((chunk) => !want.includes(chunk))) {
				await cache.delete(puzzleDataUrl(`${key}/${chunk}`));
			}
			if (want.length) chunks[key] = [...want];
			else delete chunks[key];
			store();
		}
		store();
		await this.saveEngine();
	}

	/** The engine the player uses, so the board can be analysed offline after a puzzle. */
	private async saveEngine(): Promise<void> {
		const worker = storedEngine().worker;
		if (!worker) return;
		const files = [worker, ...(worker.includes('-lite') ? [worker.replace(/\.js$/, '.wasm')] : [])];
		const cache = await caches.open(ENGINE_CACHE);
		for (const file of files) {
			const url = new URL(file, document.baseURI).href;
			if (await cache.match(url)) continue;
			const response = await fetch(url);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			await cache.put(url, response);
		}
		this.engineSaved.set(true);
	}

	private async checkEngine(): Promise<void> {
		const worker = storedEngine().worker;
		if (!worker || typeof caches === 'undefined') return;
		const match = await caches.match(new URL(worker, document.baseURI).href, { cacheName: ENGINE_CACHE }).catch(() => undefined);
		this.engineSaved.set(!!match);
	}

	private async clear(): Promise<void> {
		if (!this.saved.current() && !(await caches.has(PUZZLE_CACHE))) return;
		await caches.delete(PUZZLE_CACHE);
		this.saved.save(null);
	}
}

/**
 * The chunk files to keep for a budget, per "<length>/<band>". Every length and rating band gets one chunk,
 * so any filter still finds puzzles offline; the rest is shared out like the whole set (a band with ten
 * times the puzzles gets about ten times the chunks). Each week the window moves on to the next chunks of
 * every band, round and round.
 */
export function allocate(index: PuzzleIndex, budget: number, rotation: number): Record<string, number[]> {
	const bands = Object.entries(index.buckets).flatMap(([length, byBand]) =>
		Object.entries(byBand)
			.filter(([, info]) => info.count > 0)
			.map(([band, info]) => ({ key: `${length}/${band}`, length: Number(length), info, take: 1 })),
	);
	const bytes = (length: number, puzzles: number) => puzzles * (BYTES_PER_PUZZLE[length] ?? 220);
	const chunkBytes = (band: (typeof bands)[number]) => bytes(band.length, index.chunkSize);
	let used = bands.reduce((sum, band) => sum + bytes(band.length, chunkCount(index, band.info, 0)), 0);
	const all = bands.reduce((sum, band) => sum + bytes(band.length, band.info.count), 0);
	const room = Math.max(0, budget - used);

	for (const band of bands) {
		const share = (room * bytes(band.length, band.info.count)) / all;
		const extra = Math.min(band.info.chunks - 1, Math.floor(share / chunkBytes(band)));
		band.take += extra;
		used += extra * chunkBytes(band);
	}
	// What rounding left over goes to the bands furthest below their share.
	for (;;) {
		const next = bands
			.filter((band) => band.take < band.info.chunks && used + chunkBytes(band) <= budget)
			.sort((a, b) => b.info.count / b.take - a.info.count / a.take)[0];
		if (!next) break;
		next.take++;
		used += chunkBytes(next);
	}

	const out: Record<string, number[]> = {};
	for (const band of bands) {
		const chunks = band.info.chunks;
		const start = (rotation * band.take) % chunks;
		out[band.key] = Array.from({ length: band.take }, (_, i) => (start + i) % chunks);
	}
	return out;
}

function sizeOf(index: PuzzleIndex, chunks: Readonly<Record<string, readonly number[]>>): Pick<OfflineSet, 'puzzles' | 'bytes'> {
	let puzzles = 0;
	let bytes = 0;
	for (const [key, list] of Object.entries(chunks)) {
		const [length, band] = key.split('/');
		const info = index.buckets[length]?.[band];
		if (!info) continue;
		const count = list.reduce((sum, chunk) => sum + chunkCount(index, info, chunk), 0);
		puzzles += count;
		bytes += count * (BYTES_PER_PUZZLE[Number(length)] ?? 220);
	}
	return { puzzles, bytes };
}

/** Changes whenever the puzzle files are rebuilt. */
function dataIdOf(index: PuzzleIndex): string {
	const text = JSON.stringify([index.total, index.chunkSize, index.buckets]);
	let hash = 2166136261;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0).toString(36);
}

function readLimit(): number {
	try {
		const stored = Number(localStorage.getItem(LIMIT_KEY));
		return OFFLINE_LIMITS_MB.includes(stored) && localStorage.getItem(LIMIT_KEY) !== null ? stored : DEFAULT_LIMIT_MB;
	} catch {
		return DEFAULT_LIMIT_MB;
	}
}

function isStandalone(): boolean {
	return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}
