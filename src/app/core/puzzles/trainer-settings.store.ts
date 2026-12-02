import { Injectable, computed, inject, signal } from '@angular/core';
import { SessionService } from '../config/session.service';
import { NetworkService } from '../offline/network.service';
import { ALL_LENGTHS, PuzzleFilter } from './puzzle-repository.service';
import { TrainingMode } from './history.store';

export type Difficulty = 'easiest' | 'easier' | 'normal' | 'harder' | 'hardest';

/** Lichess's puzzle difficulties: where Rated puzzles are centred, relative to the solver's rating. */
export const DIFFICULTIES: readonly { readonly id: Difficulty; readonly label: string; readonly offset: number }[] = [
	{ id: 'easiest', label: 'Easiest', offset: -600 },
	{ id: 'easier', label: 'Easier', offset: -300 },
	{ id: 'normal', label: 'Normal', offset: 0 },
	{ id: 'harder', label: 'Harder', offset: 300 },
	{ id: 'hardest', label: 'Hardest', offset: 600 },
];

function offsetOf(difficulty: Difficulty): number {
	return DIFFICULTIES.find((option) => option.id === difficulty)?.offset ?? 0;
}

export interface TrainerSettings {
	readonly mode: TrainingMode;
	/** Rated only: how far from your rating the puzzles are centred. */
	readonly difficulty: Difficulty;
	readonly lengths: readonly number[];
	/** Practice only: the rating range to draw from; null is the end of the whole set. */
	readonly minRating: number | null;
	readonly maxRating: number | null;
}

const DEFAULTS: TrainerSettings = {
	mode: 'rated',
	difficulty: 'normal',
	lengths: ALL_LENGTHS,
	minRating: null,
	maxRating: null,
};

const KEY = 'premovedtactics.trainer.v2';

/** The Rated window widens step by step when the narrow one has nothing left. */
export const RATED_WINDOWS: readonly number[] = [125, 250, 500, 1000];
/** Practice without a rating range: around the solver's level, wider than Rated so the puzzles vary. */
export const PRACTICE_WINDOWS: readonly number[] = [250, 500, 1000];

@Injectable({ providedIn: 'root' })
export class TrainerSettingsStore {
	private readonly session = inject(SessionService);
	private readonly network = inject(NetworkService);
	private readonly state = signal<TrainerSettings>(load());

	readonly settings = this.state.asReadonly();
	/**
	 * Rated needs an account, as on Lichess: without one, every puzzle is practice and nothing is kept.
	 * It needs a connection too: offline, every puzzle is practice.
	 */
	readonly mode = computed<TrainingMode>(() => (this.session.user() && this.network.online() ? this.state().mode : 'practice'));
	readonly lengths = computed(() => this.state().lengths);
	/** Practice with no rating range chosen: the puzzles come around the solver's level, not from the whole set. */
	readonly practiceAround = computed(() => this.mode() === 'practice' && this.state().minRating === null && this.state().maxRating === null);

	set<K extends keyof TrainerSettings>(key: K, value: TrainerSettings[K]): void {
		const next = { ...this.state(), [key]: value };
		this.state.set(next);
		try {
			localStorage.setItem(KEY, JSON.stringify(next));
		} catch {
			// Kept for this session only.
		}
	}

	toggleLength(length: number): void {
		const current = new Set(this.state().lengths);
		if (current.has(length)) {
			if (current.size === 1) return;
			current.delete(length);
		} else {
			current.add(length);
		}
		this.set(
			'lengths',
			ALL_LENGTHS.filter((value) => current.has(value)),
		);
	}

	/** The windows tried in turn for the next puzzle, each wider than the one before. */
	windows(): readonly number[] {
		if (this.mode() === 'rated') return RATED_WINDOWS;
		return this.practiceAround() ? PRACTICE_WINDOWS : [0];
	}

	/**
	 * The filter for the next puzzle: Rated centres on the solver's rating, Practice uses the range, or the
	 * solver's level when no range is chosen.
	 */
	filter(rating: number, window: number): PuzzleFilter {
		const settings = this.state();
		if (this.mode() === 'rated') {
			const centre = rating + offsetOf(settings.difficulty);
			return { lengths: settings.lengths, minRating: centre - window, maxRating: centre + window };
		}
		if (this.practiceAround()) {
			return { lengths: settings.lengths, minRating: rating - window, maxRating: rating + window };
		}
		return {
			lengths: settings.lengths,
			minRating: settings.minRating ?? 0,
			maxRating: settings.maxRating ?? 9999,
		};
	}
}

function load(): TrainerSettings {
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<TrainerSettings> | null;
		if (!raw) return DEFAULTS;
		const lengths = Array.isArray(raw.lengths) ? ALL_LENGTHS.filter((value) => raw.lengths?.includes(value)) : DEFAULTS.lengths;
		const rating = (value: unknown) => (typeof value === 'number' && value > 0 && value < 9999 ? value : null);
		return {
			mode: raw.mode === 'practice' ? 'practice' : 'rated',
			difficulty: DIFFICULTIES.some((option) => option.id === raw.difficulty) ? (raw.difficulty as Difficulty) : DEFAULTS.difficulty,
			lengths: lengths.length ? lengths : DEFAULTS.lengths,
			minRating: rating(raw.minRating),
			maxRating: rating(raw.maxRating),
		};
	} catch {
		return DEFAULTS;
	}
}
