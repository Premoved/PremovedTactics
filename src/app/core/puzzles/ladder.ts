import { Injectable, computed, inject, signal } from '@angular/core';
import { PREMOVED_API } from '../config/premoved';
import { Puzzle, PuzzleRecord, PuzzleRef, puzzleFromRecord } from './puzzle.model';
import { TacticsApi } from './tactics-api.service';

interface LadderWeekEntry {
	readonly week: number;
	/** Monday the ladder opens, yyyy-mm-dd. */
	readonly from: string;
}

/** ladder-data/weeks/N.json: one week, read on its own. */
interface LadderWeekData extends LadderWeekEntry {
	readonly puzzles: readonly PuzzleRecord[];
}

/** ladder-data/index.json: the weeks and their dates, without the puzzles. */
interface LadderIndex {
	readonly version: number;
	readonly first: string;
	/** Moves in each puzzle of a week; the last value means "at least". */
	readonly lengths: readonly number[];
	readonly weeks: readonly LadderWeekEntry[];
}

/**
 * Where a ladder puzzle is found again: length 0 (no puzzle-data bucket has it), the band is its week
 * and the chunk its place in the week. The first builds wrote 0-0-0 for every ladder puzzle.
 */
export function ladderRef(week: number, index: number): PuzzleRef {
	return { length: 0, band: week, chunk: index };
}

export function isLadderRef(ref: PuzzleRef): boolean {
	return ref.length === 0;
}

export interface LadderWeek {
	readonly week: number;
	readonly from: Date;
	readonly to: Date;
	readonly lengths: readonly number[];
	readonly puzzles: readonly Puzzle[];
}

export type LadderResult = 'solved' | 'failed';

export interface WeekProgress {
	readonly results: readonly LadderResult[];
	/** Solving time of each puzzle: only while the page was open and in view. */
	readonly ms: readonly number[];
	/** Time already spent on the next puzzle, when it was left before submitting. */
	readonly pendingMs?: number;
}

/**
 * This week's players, from the shared API:
 * - scores: how many finished with each score (index = points, 0 to 40);
 * - times: among those with every point, how many took each number of minutes (index = whole minutes,
 *   the last bin holding everything from TIME_MINUTES up);
 * - puzzles: for each puzzle, how many tried it and how many solved it.
 */
export interface LadderDistribution {
	readonly scores: readonly number[];
	readonly times: readonly number[];
	readonly puzzles: readonly { readonly tried: number; readonly solved: number }[];
}

/** The time chart runs from 0 to this many minutes; longer climbs share the last bin. */
export const TIME_MINUTES = 60;

/** Points for a solved puzzle: its number of moves (2, 3, 4; 5 for the 5+ one). */
export function puzzlePoints(week: LadderWeek, index: number): number {
	return week.lengths[index];
}

/** +2 for every level of two or more puzzles solved in full (the 2-, 3- and 4-move puzzles). */
export const LEVEL_BONUS = 2;

/** The week's levels: runs of puzzles with the same number of moves. */
export function levelsOf(week: LadderWeek): { first: number; last: number; length: number }[] {
	const levels: { first: number; last: number; length: number }[] = [];
	week.lengths.forEach((length, index) => {
		const last = levels[levels.length - 1];
		if (last && last.length === length) last.last = index;
		else levels.push({ first: index, last: index, length });
	});
	return levels;
}

/** Points scored: 2/3/4/5 a puzzle, and the bonus per level done in full. 40 at most with 2+3+4+1 puzzles. */
export function pointsOf(week: LadderWeek, results: readonly LadderResult[]): number {
	let points = 0;
	week.lengths.forEach((_, index) => {
		if (results[index] === 'solved') points += puzzlePoints(week, index);
	});
	for (const level of levelsOf(week)) {
		if (level.last === level.first) continue;
		let full = true;
		for (let i = level.first; i <= level.last; i++) full &&= results[i] === 'solved';
		if (full) points += LEVEL_BONUS;
	}
	return points;
}

export function maxPointsOf(week: LadderWeek): number {
	return pointsOf(
		week,
		week.lengths.map(() => 'solved'),
	);
}

// v2: ten puzzles a week (the first format had four, and a miss ended the week).
const PROGRESS_KEY = 'premovedtactics.ladder.v2';
const DAY = 24 * 60 * 60 * 1000;

/**
 * The weekly ladders written by tools/build_ladder.py: one climb a week, from Monday 00:00 local time,
 * every puzzle at least as long and higher rated than the one before. One try per puzzle, in order; a
 * miss does not end the climb; the points are counted by pointsOf().
 */
@Injectable({ providedIn: 'root' })
export class LadderService {
	private readonly api = inject(TacticsApi);
	private index: Promise<LadderIndex> | null = null;
	private readonly weeks = new Map<number, Promise<LadderWeekData>>();
	private readonly progressState = signal<Readonly<Record<string, WeekProgress>>>(readProgress());
	/** The signed-in account whose climbs these are (HistoryStore sets it), or null for this browser's. */
	private account: number | null = null;

	readonly progress = this.progressState.asReadonly();

	/** Weeks finished with every puzzle solved, so with every point. */
	readonly perfectWeeks = computed(
		() => Object.values(this.progressState()).filter((p) => p.results.length > 0 && p.results.every((r) => r === 'solved') && p.results.length >= 10).length,
	);

	readonly weeksPlayed = computed(() => Object.values(this.progressState()).filter((p) => p.results.length > 0).length);

	async current(now = new Date()): Promise<LadderWeek | null> {
		const number = this.currentNumber(await this.loadIndex(), now);
		return number === null ? null : this.byNumber(number);
	}

	async byNumber(week: number): Promise<LadderWeek | null> {
		const index = await this.loadIndex();
		if (!index.weeks.some((entry) => entry.week === week)) return null;
		return this.toWeek(index, await this.loadWeek(week));
	}

	/** Weeks that have opened already, newest first. */
	async opened(now = new Date()): Promise<readonly LadderWeek[]> {
		const index = await this.loadIndex();
		const last = this.currentNumber(index, now) ?? 0;
		const numbers = index.weeks.filter((entry) => entry.week <= last).map((entry) => entry.week);
		const weeks = await Promise.all(numbers.map((week) => this.byNumber(week)));
		return weeks.filter((week): week is LadderWeek => week !== null).reverse();
	}

	/**
	 * A ladder puzzle to try again: from its week (the ref's band), or, for the first builds' 0-0-0, from
	 * the weeks opened so far. Never from a week that has not opened yet, nor this week's before it is played.
	 */
	async puzzleById(ref: PuzzleRef, id: string, now = new Date()): Promise<Puzzle | null> {
		const last = this.currentNumber(await this.loadIndex(), now) ?? 0;
		const weeks = ref.band > 0 ? (ref.band <= last ? [await this.byNumber(ref.band)] : []) : await this.opened(now);
		for (const week of weeks) {
			const place = week ? week.puzzles.findIndex((candidate) => candidate.id === id) : -1;
			if (!week || place < 0) continue;
			// This week's puzzles only once played: the climb takes them in order, one try each.
			if (week.week === last && !this.tried(week.week, place)) return null;
			return week.puzzles[place];
		}
		return null;
	}

	/** Whether this puzzle of the week has been played already, so it may be tried again. */
	tried(week: number, index: number): boolean {
		return index < this.progressOf(week).results.length;
	}

	progressOf(week: number): WeekProgress {
		return this.progressState()[String(week)] ?? { results: [], ms: [] };
	}

	/** The puzzle to play next, or null when the week's ten are done. */
	nextPuzzle(week: LadderWeek): number | null {
		const progress = this.progressOf(week.week);
		return progress.results.length < week.puzzles.length ? progress.results.length : null;
	}

	record(week: number, index: number, result: LadderResult, ms: number): void {
		const progress = this.progressOf(week);
		if (progress.results.length !== index) return;
		this.save(week, { results: [...progress.results, result], ms: [...progress.ms, Math.round(ms)] });
	}

	/** Keeps the time spent on a puzzle left before submitting, so the climb resumes from it. */
	savePending(week: number, index: number, ms: number): void {
		const progress = this.progressOf(week);
		if (progress.results.length !== index) return;
		this.save(week, { ...progress, pendingMs: Math.round(ms) }, true);
	}

	/** Signed in: the account's climbs replace this browser's, and every change is saved to the account. */
	useAccount(account: number, progress: Readonly<Record<string, WeekProgress>>): void {
		this.account = account;
		this.progressState.set(progress);
	}

	pendingOf(week: number, index: number): number {
		const progress = this.progressOf(week);
		return progress.results.length === index ? progress.pendingMs ?? 0 : 0;
	}

	/** Total solving time of a week, from the first puzzle to the last, pauses left out. */
	totalMs(week: number): number {
		return this.progressOf(week).ms.reduce((sum, ms) => sum + ms, 0);
	}

	private save(week: number, progress: WeekProgress, closing = false): void {
		const next = { ...this.progressState(), [String(week)]: progress };
		this.progressState.set(next);
		if (this.account !== null) {
			this.api.ladder(this.account, week, progress, closing);
			return;
		}
		// Without an account the climb is kept here (to resume it), and sent only to be counted in the
		// week's distribution; the time on an unfinished puzzle stays here.
		if (!closing) this.api.anonymousLadder(week, progress);
		try {
			localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
		} catch {
			// Kept for this session only.
		}
	}

	/** Weeks in a row, up to this one, in which at least one puzzle was tried. */
	streak(currentWeek: number): number {
		let count = 0;
		for (let week = currentWeek; week >= 1; week--) {
			if (this.progressOf(week).results.length) count++;
			else if (week !== currentWeek) break;
		}
		return count;
	}

	/**
	 * How many players finished this week's ladder with each score (index = points), and more, from the
	 * shared API: every climb, with an account or without. Null when the API cannot be reached.
	 */
	async distribution(week: number): Promise<LadderDistribution | null> {
		if (!PREMOVED_API) return null;
		try {
			// This browser's own climb first, so it is among the ones counted.
			await (this.account !== null ? this.api.flush(this.account) : this.api.flushAnonymous());
			const response = await fetch(`${PREMOVED_API}/tactics/ladder/${week}/distribution`, { credentials: 'include' });
			if (!response.ok) return null;
			const body = (await response.json()) as { scores?: unknown; times?: unknown; puzzles?: unknown };
			const numbers = (value: unknown): value is number[] => Array.isArray(value) && value.every((n) => typeof n === 'number');
			const puzzles = Array.isArray(body.puzzles)
				? (body.puzzles as { tried?: unknown; solved?: unknown }[]).map((p) => ({
						tried: typeof p?.tried === 'number' ? p.tried : 0,
						solved: typeof p?.solved === 'number' ? p.solved : 0,
					}))
				: null;
			return numbers(body.scores) && numbers(body.times) && puzzles ? { scores: body.scores, times: body.times, puzzles } : null;
		} catch {
			return null;
		}
	}

	/** The week open now (from Monday 00:00 local time), or null before the first or after the last. */
	private currentNumber(index: LadderIndex, now: Date): number | null {
		const first = localDate(index.first);
		const number = Math.floor((startOfDay(now).getTime() - first.getTime() + DAY / 2) / (7 * DAY)) + 1;
		return index.weeks.some((entry) => entry.week === number) ? number : null;
	}

	private loadIndex(): Promise<LadderIndex> {
		this.index ??= fetchJson<LadderIndex>('ladder-data/index.json').catch((error: unknown) => {
			this.index = null;
			throw error;
		});
		return this.index;
	}

	private loadWeek(week: number): Promise<LadderWeekData> {
		let data = this.weeks.get(week);
		if (!data) {
			data = fetchJson<LadderWeekData>(`ladder-data/weeks/${week}.json`).catch((error: unknown) => {
				this.weeks.delete(week);
				throw error;
			});
			this.weeks.set(week, data);
		}
		return data;
	}

	private toWeek(index: LadderIndex, data: LadderWeekData): LadderWeek {
		const from = localDate(data.from);
		return {
			week: data.week,
			from,
			to: new Date(from.getTime() + 6 * DAY),
			lengths: index.lengths,
			puzzles: data.puzzles.map((record, place) => puzzleFromRecord(record, ladderRef(data.week, place))),
		};
	}
}

async function fetchJson<T>(path: string): Promise<T> {
	const response = await fetch(`${baseUrl()}${path}`, { cache: 'no-cache' });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return (await response.json()) as T;
}

function localDate(iso: string): Date {
	const [year, month, day] = iso.split('-').map(Number);
	return new Date(year, month - 1, day);
}

function startOfDay(date: Date): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function readProgress(): Record<string, WeekProgress> {
	try {
		return JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '{}') as Record<string, WeekProgress>;
	} catch {
		return {};
	}
}

function baseUrl(): string {
	const base = document.baseURI;
	return base.endsWith('/') ? base : `${base}/`;
}
