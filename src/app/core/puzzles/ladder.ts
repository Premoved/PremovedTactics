import { Injectable, computed, inject, signal } from '@angular/core';
import { PREMOVED_API } from '../config/premoved';
import { Puzzle, PuzzleRecord, puzzleFromRecord } from './puzzle.model';
import { TacticsApi } from './tactics-api.service';

interface LadderWeekData {
	readonly week: number;
	/** Monday the ladder opens, yyyy-mm-dd. */
	readonly from: string;
	readonly puzzles: readonly PuzzleRecord[];
}

interface LadderFile {
	readonly version: number;
	readonly first: string;
	/** Moves in each puzzle of a week; the last value means "at least". */
	readonly lengths: readonly number[];
	readonly weeks: readonly LadderWeekData[];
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
	private file: Promise<LadderFile> | null = null;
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
		const file = await this.load();
		const first = localDate(file.first);
		const index = Math.floor((startOfDay(now).getTime() - first.getTime() + DAY / 2) / (7 * DAY));
		return this.week(file, index);
	}

	async byNumber(week: number): Promise<LadderWeek | null> {
		return this.week(await this.load(), week - 1);
	}

	/** Weeks that have opened already, newest first. */
	async opened(now = new Date()): Promise<readonly LadderWeek[]> {
		const file = await this.load();
		const current = await this.current(now);
		const last = current ? current.week : 0;
		return file.weeks
			.filter((week) => week.week <= last)
			.map((week) => this.week(file, week.week - 1))
			.filter((week): week is LadderWeek => week !== null)
			.reverse();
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

	private load(): Promise<LadderFile> {
		this.file ??= fetch(`${baseUrl()}ladder-data/ladders.json`, { cache: 'no-cache' })
			.then(async (response) => {
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				return (await response.json()) as LadderFile;
			})
			.catch((error: unknown) => {
				this.file = null;
				throw error;
			});
		return this.file;
	}

	private week(file: LadderFile, index: number): LadderWeek | null {
		const data = file.weeks[index];
		if (!data) return null;
		const from = localDate(data.from);
		return {
			week: data.week,
			from,
			to: new Date(from.getTime() + 6 * DAY),
			lengths: file.lengths,
			puzzles: data.puzzles.map((record) => puzzleFromRecord(record, { length: 0, band: 0, chunk: 0 })),
		};
	}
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
