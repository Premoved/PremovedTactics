import { Injectable, signal } from '@angular/core';
import { puzzleDataUrl } from '../puzzles/puzzle-data';

/** The browser cache holding the puzzle files kept for offline use. */
export const PUZZLE_CACHE = 'tactics-puzzles-v1';

const KEY = 'premovedtactics.offline-set.v1';

/** The puzzles kept on this device for Practice without a connection. */
export interface OfflineSet {
	/** The puzzle files it was taken from: a rebuild of the files gives a new id and a new set. */
	readonly dataId: string;
	/** How many times the set has been swapped for new puzzles. */
	readonly rotation: number;
	readonly rotatedAt: number;
	readonly updatedAt: number;
	/** The chunk files kept, per "<length>/<band>". */
	readonly chunks: Readonly<Record<string, readonly number[]>>;
	readonly puzzles: number;
	readonly bytes: number;
}

/** What the offline set holds, and the saved files themselves. Filled by OfflineStore, read by PuzzleRepository. */
@Injectable({ providedIn: 'root' })
export class OfflineSetState {
	private readonly state = signal<OfflineSet | null>(read());

	readonly current = this.state.asReadonly();

	save(next: OfflineSet | null): void {
		this.state.set(next);
		try {
			if (next) localStorage.setItem(KEY, JSON.stringify(next));
			else localStorage.removeItem(KEY);
		} catch {
			// Kept for this visit only.
		}
	}

	/** A saved puzzle file ("index" or "<length>/<band>/<chunk>"), or null when it is not kept. */
	async read<T>(path: string): Promise<T | null> {
		if (typeof caches === 'undefined') return null;
		try {
			const cache = await caches.open(PUZZLE_CACHE);
			const response = await cache.match(puzzleDataUrl(path));
			return response ? ((await response.json()) as T) : null;
		} catch {
			return null;
		}
	}
}

function read(): OfflineSet | null {
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as OfflineSet | null;
		return raw && typeof raw.dataId === 'string' && raw.chunks && typeof raw.chunks === 'object' ? raw : null;
	} catch {
		return null;
	}
}
