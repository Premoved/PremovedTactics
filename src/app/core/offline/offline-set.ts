import { Injectable, signal } from '@angular/core';
import { puzzleDataUrl } from '../puzzles/puzzle-data';

export const PUZZLE_CACHE = 'tactics-puzzles-v1';

const KEY = 'premovedtactics.offline-set.v1';

export interface OfflineSet {
	/** A rebuild of the puzzle files gives a new id and a new set. */
	readonly dataId: string;
	readonly rotation: number;
	readonly rotatedAt: number;
	readonly updatedAt: number;
	readonly chunks: Readonly<Record<string, readonly number[]>>;
	readonly puzzles: number;
	readonly bytes: number;
}

/** Filled by OfflineStore, read by PuzzleRepository. */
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
