import { Puzzle, PuzzleRef, parseRefKey, refKey } from './puzzle.model';

/**
 * The rated puzzle an account started and has not submitted or skipped yet: shown again when the puzzles
 * page opens, after a closed app or another page, so leaving is not a way out of a hard puzzle. Kept in
 * this browser, for one account at a time.
 */
const KEY = 'premovedtactics.unfinished-rated';

export interface Unfinished {
	readonly ref: PuzzleRef;
	readonly id: string;
}

export function readUnfinished(userId: number): Unfinished | null {
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
			user?: unknown;
			ref?: unknown;
			id?: unknown;
		} | null;
		if (!raw || raw.user !== userId || typeof raw.id !== 'string' || typeof raw.ref !== 'string') return null;
		const ref = parseRefKey(raw.ref);
		return ref ? { ref, id: raw.id } : null;
	} catch {
		return null;
	}
}

export function saveUnfinished(userId: number, puzzle: Puzzle): void {
	try {
		localStorage.setItem(KEY, JSON.stringify({ user: userId, ref: refKey(puzzle.ref), id: puzzle.id }));
	} catch {
		// Kept for this visit only: nothing to show again after a reload.
	}
}

export function clearUnfinished(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		// Nothing was kept.
	}
}
