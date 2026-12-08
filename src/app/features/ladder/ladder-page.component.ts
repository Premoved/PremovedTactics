import { Component, computed, effect, inject, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { refKey } from '../../core/puzzles/puzzle.model';
import { NetworkService } from '../../core/offline/network.service';
import {
	LadderDistribution,
	LadderResult,
	LadderService,
	LadderWeek,
	TIME_MINUTES,
	levelsOf,
	maxPointsOf,
	pointsOf,
} from '../../core/puzzles/ladder';

type StepState = LadderResult | 'current' | 'locked';

interface Step {
	readonly index: number;
	readonly state: StepState;
	readonly title: string;
	/** A puzzle already played opens again, as practice: its id and ref for the puzzle page. */
	readonly again: { readonly id: string; readonly ref: string } | null;
}

/** Puzzles of the same length, shown as one rung: "3–5 · 3 moves". */
interface Rung {
	readonly range: string;
	readonly moves: string;
	readonly steps: readonly Step[];
}

interface ChartBar {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
	/** Under the bar; empty for no tick. */
	readonly label: string;
	/** Above the bar; empty for none. */
	readonly value: string;
	readonly tip: string;
	readonly mine: boolean;
	readonly zero: boolean;
}

interface Chart {
	readonly bars: readonly ChartBar[];
	/** The player's own result, drawn as a line across the chart. */
	readonly marker: { readonly x: number; readonly label: string } | null;
}

interface CurveChart {
	readonly area: string;
	readonly line: string;
	readonly ticks: readonly { readonly x: number; readonly label: string }[];
	readonly marker: { readonly x: number; readonly label: string };
}

// The charts' drawing box (SVG user units): bars between the top label row and the axis labels.
export const CHART = { width: 360, height: 128, top: 22, bottom: 18, side: 6 };
const PLOT_H = CHART.height - CHART.top - CHART.bottom;

/**
 * The weekly ladder: this week's ten puzzles as four levels, the points (out of 40), and how this week's
 * players did, drawn as in Wordle-style games, with a line at the player's own result.
 */
@Component({
	selector: 'app-ladder-page',
	standalone: true,
	imports: [DatePipe, NgTemplateOutlet, RouterLink],
	templateUrl: './ladder-page.component.html',
	styleUrl: './ladder-page.component.scss',
})
export class LadderPageComponent {
	readonly ladder = inject(LadderService);
	readonly network = inject(NetworkService);
	private readonly router = inject(Router);
	readonly chart = CHART;

	readonly week = signal<LadderWeek | null>(null);
	/** True once loaded with no ladder for this week (the prepared weeks have run out). */
	readonly none = signal(false);
	readonly error = signal(false);
	/** This week's players, from the shared API; null while it is not live. */
	readonly players = signal<LadderDistribution | null>(null);

	readonly progress = computed(() => {
		const week = this.week();
		return week ? this.ladder.progress()[String(week.week)] ?? { results: [], ms: [] } : null;
	});

	readonly next = computed(() => {
		const week = this.week();
		this.progress();
		return week ? this.ladder.nextPuzzle(week) : null;
	});

	readonly finished = computed(() => this.week() !== null && this.next() === null);
	readonly size = computed(() => this.week()?.puzzles.length ?? 10);

	/** Points: 2/3/4/5 a puzzle and +2 per level solved in full, out of 40. */
	readonly points = computed(() => {
		const week = this.week();
		return week ? pointsOf(week, this.progress()?.results ?? []) : 0;
	});
	readonly maxPoints = computed(() => {
		const week = this.week();
		return week ? maxPointsOf(week) : 40;
	});

	/** Every point: only then does the time chart show. */
	readonly perfect = computed(() => this.finished() && this.points() === this.maxPoints());

	/** The levels from the top down: 10 · 5+ moves, 6–9 · 4 moves, 3–5 · 3 moves, 1–2 · 2 moves. */
	readonly rungs = computed<readonly Rung[]>(() => {
		const week = this.week();
		const progress = this.progress();
		if (!week || !progress) return [];
		const levels = levelsOf(week);
		return levels
			.map((level, i) => {
				const steps: Step[] = [];
				for (let index = level.first; index <= level.last; index++) {
					const result: LadderResult | undefined = progress.results[index];
					const state: StepState = result ?? (index === this.next() ? 'current' : 'locked');
					const rating = week.puzzles[index].rating;
					const title = result
						? `Puzzle ${index + 1}: ${result === 'solved' ? `solved, +${level.length}` : 'missed'} · ${rating} · Try again`
						: `Puzzle ${index + 1} · ${level.length} points`;
					const puzzle = week.puzzles[index];
					const again = result ? { id: puzzle.id, ref: refKey(puzzle.ref) } : null;
					steps.push({ index, state, title, again });
				}
				return {
					range: level.first === level.last ? `${level.first + 1}` : `${level.first + 1}–${level.last + 1}`,
					moves: `${level.length}${i === levels.length - 1 ? '+' : ''} moves`,
					steps,
				};
			})
			.reverse();
	});

	/** This week's scores, 0 to 40: every player's from the API, or this browser's own when it cannot be reached. */
	readonly scoreChart = computed<Chart>(() => {
		const max = this.maxPoints();
		const counts = Array.from({ length: max + 1 }, (_, points) => this.players()?.scores[points] ?? 0);
		const mine = this.finished() ? this.points() : -1;
		if (!this.players() && mine >= 0) counts[mine] += 1;
		return barChart(
			counts.map((count, points) => ({
				value: count,
				label: points % 5 === 0 ? String(points) : '',
				tip: `${points} points: ${count} ${count === 1 ? 'player' : 'players'}`,
				mine: points === mine,
				text: '',
			})),
			mine >= 0 ? { at: mine + 0.5, label: `You · ${mine}/${max}` } : null,
			0.8,
		);
	});

	/** How many solve each puzzle (success rate), as tried by everyone, or by this browser when the API cannot be reached. */
	readonly puzzleChart = computed<Chart>(() => {
		const week = this.week();
		const results = this.progress()?.results ?? [];
		const rows = (week?.puzzles ?? []).map((_, index) => {
			const shared = this.players()?.puzzles[index];
			const tried = shared ? shared.tried : results[index] ? 1 : 0;
			const solved = shared ? shared.solved : results[index] === 'solved' ? 1 : 0;
			return { index, tried, solved, rate: tried ? solved / tried : 0 };
		});
		return barChart(
			rows.map((row) => ({
				value: row.rate,
				label: String(row.index + 1),
				tip: row.tried ? `Puzzle ${row.index + 1}: ${row.solved} of ${row.tried} solved` : `Puzzle ${row.index + 1}: not tried yet`,
				mine: results[row.index] === 'solved',
				text: row.tried ? `${Math.round(row.rate * 100)}%` : '',
			})),
			null,
			0.62,
			1,
		);
	});

	/** For the players with every point: how long the whole climb took, as a smooth curve. */
	readonly timeChart = computed<CurveChart | null>(() => {
		const week = this.week();
		if (!week || !this.perfect()) return null;
		const ms = this.ladder.totalMs(week.week);
		const minutes = ms / 60000;
		const bins = Array.from({ length: TIME_MINUTES + 1 }, (_, m) => this.players()?.times[m] ?? 0);
		if (!this.players()) bins[Math.min(TIME_MINUTES, Math.floor(minutes))] += 1;
		return curveChart(bins, Math.min(TIME_MINUTES, minutes), `You · ${formatTime(ms)}`);
	});

	readonly streak = computed(() => {
		const week = this.week();
		this.ladder.progress();
		return week ? this.ladder.streak(week.week) : 0;
	});

	readonly solved = computed(() => this.progress()?.results.filter((r) => r === 'solved').length ?? 0);

	constructor() {
		this.ladder
			.current()
			.then((week) => {
				this.week.set(week);
				this.none.set(week === null);
			})
			.catch((error: unknown) => {
				console.error('PremovedTactics: the weekly ladder could not be loaded.', error);
				this.error.set(true);
			});

		effect(() => {
			const week = this.week();
			if (!week) return;
			void this.ladder.distribution(week.week).then((counts) => this.players.set(counts));
		});
	}

	climb(): void {
		const week = this.week();
		const index = this.next();
		if (!week || index === null) return;
		void this.router.navigate(['/puzzles'], { queryParams: { ladder: week.week, puzzle: index } });
	}
}

interface BarInput {
	readonly value: number;
	readonly label: string;
	readonly tip: string;
	readonly mine: boolean;
	/** Shown above the bar; the value itself when empty and above zero. */
	readonly text: string;
}

/** Vertical bars in equal slots; `marker.at` is a position in slots (0 = left edge of the first). */
function barChart(rows: readonly BarInput[], marker: { at: number; label: string } | null, fill: number, top?: number): Chart {
	const slot = (CHART.width - 2 * CHART.side) / rows.length;
	const max = top ?? Math.max(1, ...rows.map((row) => row.value));
	const bars = rows.map((row, i) => {
		const h = row.value > 0 ? Math.max(3, (row.value / max) * PLOT_H) : 2;
		const w = slot * fill;
		return {
			x: CHART.side + i * slot + (slot - w) / 2,
			y: CHART.top + PLOT_H - h,
			w,
			h,
			label: row.label,
			value: row.text || (row.value > 0 && rows.length <= 12 ? String(row.value) : ''),
			tip: row.tip,
			mine: row.mine,
			zero: row.value <= 0,
		};
	});
	return { bars, marker: marker ? { x: CHART.side + marker.at * slot, label: marker.label } : null };
}

/** A smooth curve over minute bins (each spread over its neighbours), with a line at the player's time. */
function curveChart(bins: readonly number[], mine: number, label: string): CurveChart {
	const n = bins.length;
	const width = CHART.width - 2 * CHART.side;
	const smooth = bins.map((_, i) => {
		let sum = 0;
		let weight = 0;
		for (let j = 0; j < n; j++) {
			const w = Math.exp(-((i - j) ** 2) / (2 * 2.2 ** 2));
			sum += bins[j] * w;
			weight += w;
		}
		return sum / weight;
	});
	const max = Math.max(1e-9, ...smooth);
	const points = smooth.map((value, i) => ({
		x: CHART.side + (i / (n - 1)) * width,
		y: CHART.top + PLOT_H - (value / max) * PLOT_H * 0.95,
	}));
	// Catmull-Rom through the points, as cubic Béziers.
	let line = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
	for (let i = 0; i < points.length - 1; i++) {
		const p0 = points[Math.max(0, i - 1)];
		const p1 = points[i];
		const p2 = points[i + 1];
		const p3 = points[Math.min(points.length - 1, i + 2)];
		const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
		const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
		line += ` C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
	}
	const base = CHART.top + PLOT_H;
	const area = `${line} L ${points[points.length - 1].x.toFixed(1)} ${base} L ${points[0].x.toFixed(1)} ${base} Z`;
	const ticks = [0, 10, 20, 30, 40, 50, 60].map((m) => ({
		x: CHART.side + (m / (n - 1)) * width,
		label: m === TIME_MINUTES ? `${m}+ min` : String(m),
	}));
	return { area, line, ticks, marker: { x: CHART.side + (mine / (n - 1)) * width, label } };
}

function formatTime(ms: number): string {
	const seconds = Math.round(ms / 1000);
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
