import { Injectable, computed, signal } from '@angular/core';
import { INITIAL_RATING, PlayerRating, ratePuzzle } from './rating';
import { Puzzle, PuzzleRef } from './puzzle.model';

export type TrainingMode = 'rated' | 'practice';
/** How an attempt was played: the two training modes, or a rung of the weekly ladder (never rated). */
export type AttemptMode = TrainingMode | 'ladder';

export interface Attempt {
	readonly id: string;
	readonly ref: PuzzleRef;
	readonly puzzleRating: number;
	readonly length: number;
	readonly solved: boolean;
	/** Index of the first wrong move, when not solved. */
	readonly failedAt: number | null;
	/** Thinking time, from the moment the position could be played to the submit. */
	readonly ms: number;
	readonly at: number;
	readonly mode: AttemptMode;
	/** Rating before and after, for rated attempts only. */
	readonly before: number | null;
	readonly after: number | null;
}

export interface LengthStats {
	readonly length: number;
	readonly attempts: number;
	readonly solved: number;
	readonly averageMs: number;
}

const RATING_KEY = 'premovedtactics.rating';
const ATTEMPTS_KEY = 'premovedtactics.attempts';
const SEEN_KEY = 'premovedtactics.seen';
const MAX_ATTEMPTS = 5000;
const MAX_SEEN = 50000;

/** The solver's rating and attempts, on this device. With an account these go to the server. */
@Injectable({ providedIn: 'root' })
export class HistoryStore {
	private readonly ratingState = signal<PlayerRating>(read(RATING_KEY, INITIAL_RATING));
	private readonly attemptList = signal<readonly Attempt[]>(read(ATTEMPTS_KEY, []));
	private readonly seenIds = new Set<string>(read<string[]>(SEEN_KEY, []));

	readonly rating = this.ratingState.asReadonly();
	readonly attempts = this.attemptList.asReadonly();

	readonly ratedAttempts = computed(() => this.attemptList().filter((attempt) => attempt.mode === 'rated'));

	readonly byLength = computed<readonly LengthStats[]>(() => {
		const groups = new Map<number, Attempt[]>();
		for (const attempt of this.attemptList()) {
			const key = Math.min(attempt.length, 5);
			groups.set(key, [...(groups.get(key) ?? []), attempt]);
		}
		return [...groups.entries()]
			.sort(([a], [b]) => a - b)
			.map(([length, list]) => ({
				length,
				attempts: list.length,
				solved: list.filter((attempt) => attempt.solved).length,
				averageMs: list.reduce((sum, attempt) => sum + attempt.ms, 0) / list.length,
			}));
	});

	seen(): ReadonlySet<string> {
		return this.seenIds;
	}

	hasAttempted(id: string): boolean {
		return this.attemptList().some((attempt) => attempt.id === id);
	}

	/**
	 * Saves an attempt. Only the first try at a puzzle in Rated mode moves the rating, so a retry
	 * from History can never be farmed.
	 */
	record(puzzle: Puzzle, length: number, solved: boolean, failedAt: number | null, ms: number, mode: AttemptMode): Attempt {
		const rated = mode === 'rated' && !this.hasAttempted(puzzle.id);
		const before = this.ratingState();
		const after = rated ? ratePuzzle(before, puzzle.rating, solved, puzzle.deviation) : before;

		const attempt: Attempt = {
			id: puzzle.id,
			ref: puzzle.ref,
			puzzleRating: puzzle.rating,
			length,
			solved,
			failedAt,
			ms: Math.round(ms),
			at: Date.now(),
			mode: rated ? 'rated' : mode === 'ladder' ? 'ladder' : 'practice',
			before: rated ? before.rating : null,
			after: rated ? after.rating : null,
		};

		if (rated) {
			this.ratingState.set(after);
			write(RATING_KEY, after);
		}
		const list = [attempt, ...this.attemptList()].slice(0, MAX_ATTEMPTS);
		this.attemptList.set(list);
		write(ATTEMPTS_KEY, list);

		this.seenIds.add(puzzle.id);
		if (this.seenIds.size > MAX_SEEN) {
			const first = this.seenIds.values().next().value;
			if (first !== undefined) this.seenIds.delete(first);
		}
		write(SEEN_KEY, [...this.seenIds]);
		return attempt;
	}

	reset(): void {
		this.ratingState.set(INITIAL_RATING);
		this.attemptList.set([]);
		this.seenIds.clear();
		for (const key of [RATING_KEY, ATTEMPTS_KEY, SEEN_KEY]) {
			try {
				localStorage.removeItem(key);
			} catch {
				// Storage unavailable: nothing was kept there anyway.
			}
		}
	}
}

function read<T>(key: string, fallback: T): T {
	try {
		const stored = localStorage.getItem(key);
		return stored ? (JSON.parse(stored) as T) : fallback;
	} catch {
		return fallback;
	}
}

function write(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Private mode, or the quota is full: kept in memory for this session.
	}
}
