import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { SessionService } from '../config/session.service';
import { LadderService } from './ladder';
import { INITIAL_RATING, PlayerRating, ratePuzzle } from './rating';
import { Puzzle, PuzzleRef } from './puzzle.model';
import { AccountData, TacticsApi, randomId } from './tactics-api.service';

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
	/** Set on attempts sent to the account: matches the server's answer to the attempt. */
	readonly clientId?: string;
}

export interface LengthStats {
	readonly length: number;
	readonly attempts: number;
	readonly solved: number;
	readonly averageMs: number;
}

/** Signed out: Practice's level on this device, which follows the results (not a rating, nothing is sent). */
const PRACTICE_LEVEL_KEY = 'premovedtactics.practice-level';
/** The account's last rating seen on this device, for Practice when the app opens offline. */
const LAST_RATING_KEY = 'premovedtactics.last-rating';

/** Kept in the browser before accounts existed; removed on the next visit. */
const OLD_KEYS = ['premovedtactics.rating', 'premovedtactics.attempts', 'premovedtactics.seen'];
const MAX_ATTEMPTS = 5000;

/**
 * The solver's rating and attempts: the account's, kept on the server. Without an account nothing is kept,
 * as on Lichess: puzzles are practice, and the attempts of this visit are only held in memory (to show the
 * result, and not to offer the same puzzle twice).
 */
@Injectable({ providedIn: 'root' })
export class HistoryStore {
	private readonly session = inject(SessionService);
	private readonly api = inject(TacticsApi);
	private readonly ladder = inject(LadderService);

	private readonly ratingState = signal<PlayerRating>(INITIAL_RATING);
	private readonly attemptList = signal<readonly Attempt[]>([]);
	private readonly seenIds = new Set<string>();
	/** The signed-in account whose data is shown, or null for this browser's. */
	private account: number | null = null;

	readonly rating = this.ratingState.asReadonly();
	readonly attempts = this.attemptList.asReadonly();

	private readonly practiceLevel = signal<PlayerRating>(readRating(PRACTICE_LEVEL_KEY) ?? INITIAL_RATING);
	/** Signed in, but the app opened offline: the account's rating as last seen here. */
	private readonly offlineRating = signal<number | null>(null);

	/**
	 * Where Practice draws from when no rating range is chosen: the account's rating; offline, the last one
	 * seen on this device; signed out, a level of this device that moves with the results.
	 */
	readonly practiceRating = computed(() =>
		Math.round(this.session.user() ? this.ratingState().rating : (this.offlineRating() ?? this.practiceLevel().rating)),
	);
	readonly practiceFollowsResults = computed(() => !this.session.user() && this.offlineRating() === null);

	/** Settled once the rating, history and ladder shown are the right ones: the account's or this browser's. */
	readonly ready: Promise<void> = this.connect();
	private connected = false;

	constructor() {
		// Signed in after the start: the app opened offline, and the connection came back.
		effect(() => {
			const user = this.session.user();
			if (user && this.connected && this.account === null) void this.connectAccount(user.id);
		});
	}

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
		const first = !this.hasAttempted(puzzle.id);
		const rated = mode === 'rated' && first;
		const before = this.ratingState();
		const after = rated ? ratePuzzle(before, puzzle.rating, solved, puzzle.deviation) : before;
		const clientId = this.account !== null ? randomId() : undefined;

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
			...(clientId ? { clientId } : {}),
		};

		if (rated) this.setRating(after);
		if (mode === 'practice' && first && this.practiceFollowsResults()) {
			// Signed out, Practice adapts: the level moves like a rating, from the first try at each puzzle.
			const level = ratePuzzle(this.practiceLevel(), puzzle.rating, solved, puzzle.deviation);
			this.practiceLevel.set(level);
			saveRating(PRACTICE_LEVEL_KEY, level);
		}
		const list = [attempt, ...this.attemptList()].slice(0, MAX_ATTEMPTS);
		this.attemptList.set(list);

		if (this.account !== null && clientId) {
			// The same rating is worked out on the server, which keeps it; its answer replaces this one.
			void this.send(this.account, clientId, puzzle, attempt);
		}

		this.seenIds.add(puzzle.id);
		return attempt;
	}

	private async send(account: number, clientId: string, puzzle: Puzzle, attempt: Attempt): Promise<void> {
		let answer;
		try {
			answer = await this.api.attempt(account, {
				clientId,
				id: attempt.id,
				ref: attempt.ref,
				puzzleRating: attempt.puzzleRating,
				puzzleDeviation: puzzle.deviation ?? null,
				length: attempt.length,
				solved: attempt.solved,
				failedAt: attempt.failedAt,
				ms: attempt.ms,
				mode: attempt.mode,
			});
		} catch {
			return; // Waits in the outbox; sent on the next visit.
		}
		if (!answer || this.account !== account) return;
		this.setRating(answer.rating);
		this.attemptList.update((list) => list.map((a) => (a.clientId === clientId ? answer.attempt : a)));
	}

	/** Shows the account's data when someone is signed in. */
	private async connect(): Promise<void> {
		for (const key of OLD_KEYS) {
			try {
				localStorage.removeItem(key);
			} catch {
				// Nothing was kept there.
			}
		}
		await this.session.ready;
		const user = this.session.user();
		if (!user) {
			if (this.session.isUnreachable()) {
				// Offline: someone who was signed in here keeps Practice around their rating.
				this.offlineRating.set(readRating(LAST_RATING_KEY)?.rating ?? null);
			} else {
				// Signed out: a rating kept for an account is not this visitor's.
				saveRating(LAST_RATING_KEY, null);
			}
			void this.api.flushAnonymous();
		} else {
			await this.connectAccount(user.id);
		}
		this.connected = true;
	}

	private async connectAccount(account: number): Promise<void> {
		try {
			await this.api.flush(account);
			const data = await this.api.me();
			if (!data) return;
			this.adopt(account, data);
		} catch {
			// The API is unreachable: this browser's data stays on screen, and nothing is sent.
		}
	}

	private adopt(account: number, data: AccountData): void {
		this.account = account;
		this.offlineRating.set(null);
		this.setRating(data.rating);
		this.attemptList.set(data.attempts);
		for (const attempt of data.attempts) this.seenIds.add(attempt.id);
		this.ladder.useAccount(account, data.ladder);
	}

	private setRating(rating: PlayerRating): void {
		this.ratingState.set(rating);
		saveRating(LAST_RATING_KEY, rating);
	}
}

function readRating(key: string): PlayerRating | null {
	try {
		const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as PlayerRating | null;
		return raw && typeof raw.rating === 'number' && typeof raw.deviation === 'number' && typeof raw.volatility === 'number' ? raw : null;
	} catch {
		return null;
	}
}

function saveRating(key: string, rating: PlayerRating | null): void {
	try {
		if (rating) localStorage.setItem(key, JSON.stringify(rating));
		else localStorage.removeItem(key);
	} catch {
		// Kept for this visit only.
	}
}
