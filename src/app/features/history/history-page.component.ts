import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HistoryStore } from '../../core/puzzles/history.store';
import { SessionService } from '../../core/config/session.service';
import { NetworkService } from '../../core/offline/network.service';
import { signInUrl } from '../../core/config/premoved';
import { isProvisional } from '../../core/puzzles/rating';
import { refKey } from '../../core/puzzles/puzzle.model';

interface ChartPoint {
	readonly x: number;
	readonly y: number;
}

const CHART_W = 640;
const CHART_H = 180;
const PAD = 8;

@Component({
	selector: 'app-history-page',
	standalone: true,
	imports: [RouterLink, DatePipe, DecimalPipe],
	templateUrl: './history-page.component.html',
	styleUrl: './history-page.component.scss',
})
export class HistoryPageComponent {
	readonly history = inject(HistoryStore);
	readonly session = inject(SessionService);
	readonly network = inject(NetworkService);

	signInUrl(): string {
		return signInUrl(location.href);
	}

	readonly rating = computed(() => this.history.rating());
	readonly provisional = computed(() => isProvisional(this.history.rating()));
	readonly recent = computed(() => this.history.attempts().slice(0, 100));

	readonly totals = computed(() => {
		const attempts = this.history.attempts();
		const solved = attempts.filter((attempt) => attempt.solved).length;
		const rated = this.history.ratedAttempts();
		const ratings = rated.map((attempt) => attempt.after ?? 0);
		return {
			attempts: attempts.length,
			solved,
			rate: attempts.length ? Math.round((solved / attempts.length) * 100) : 0,
			best: ratings.length ? Math.max(...ratings) : null,
			time: formatDuration(attempts.reduce((sum, attempt) => sum + attempt.ms, 0)),
		};
	});

	readonly chart = computed(() => {
		const rated = [...this.history.ratedAttempts()].reverse();
		if (rated.length < 2) return null;
		const values = [rated[0].before ?? 1500, ...rated.map((attempt) => attempt.after ?? 1500)];
		const min = Math.min(...values);
		const max = Math.max(...values);
		const span = Math.max(max - min, 50);
		const points: ChartPoint[] = values.map((value, index) => ({
			x: PAD + (index / (values.length - 1)) * (CHART_W - 2 * PAD),
			y: PAD + (1 - (value - min) / span) * (CHART_H - 2 * PAD),
		}));
		return {
			width: CHART_W,
			height: CHART_H,
			line: points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' '),
			area: `${PAD},${CHART_H - PAD} ${points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')} ${CHART_W - PAD},${CHART_H - PAD}`,
			min,
			max,
			count: rated.length,
		};
	});

	refOf(ref: Parameters<typeof refKey>[0]): string {
		return refKey(ref);
	}

	lengthName(length: number): string {
		return length >= 5 ? '5+' : String(length);
	}

	seconds(ms: number): string {
		const total = Math.round(ms / 1000);
		return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m ${(total % 60).toString().padStart(2, '0')}s`;
	}

	delta(before: number | null, after: number | null): string {
		if (before === null || after === null) return '';
		const change = after - before;
		return `${change > 0 ? '+' : change < 0 ? '−' : '±'}${Math.abs(change)}`;
	}
}

/** 0:42, 12:05, 3h 07m: the time spent on every attempt together. */
function formatDuration(ms: number): string {
	const seconds = Math.round(ms / 1000);
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = seconds % 60;
	if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
	return `${minutes}:${String(rest).padStart(2, '0')}`;
}
