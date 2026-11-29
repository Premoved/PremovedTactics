import { Injectable, computed, inject, signal } from '@angular/core';
import { BoardThemeService } from '../board/board-theme.service';
import {
	AppPreferences,
	DEFAULT_PREFERENCES,
	normalisePreferences,
	preferencesEqual,
} from '../models/preferences.model';

const STORAGE_KEY = 'premovedtactics.preferences';

// Same draft/committed model as PremovedPrep's store, kept on this device only: the MVP has no
// account. Signing in to the shared Premoved backend would sync the committed copy.
@Injectable({ providedIn: 'root' })
export class PreferencesStore {
	private readonly boardTheme = inject(BoardThemeService);

	private readonly draft = signal<AppPreferences>(DEFAULT_PREFERENCES);
	private readonly committed = signal<AppPreferences>(DEFAULT_PREFERENCES);

	readonly preferences = this.draft.asReadonly();
	readonly saved = this.committed.asReadonly();

	readonly pieceSet = computed(() => this.draft().pieceSet);
	readonly boardThemeId = computed(() => this.draft().boardTheme);
	readonly coordinates = computed(() => this.draft().coordinates);
	readonly moveDests = computed(() => this.draft().moveDests);
	readonly sound = computed(() => this.draft().sound);
	readonly showLength = computed(() => this.draft().showLength);
	readonly autoNext = computed(() => this.draft().autoNext);
	readonly arrowColors = computed(() => this.draft().arrowColors);

	readonly dirty = computed(() => !preferencesEqual(this.draft(), this.committed()));
	readonly atDefaults = computed(() => preferencesEqual(this.draft(), DEFAULT_PREFERENCES));

	init(): void {
		const stored = this.read();
		this.committed.set(stored);
		this.draft.set(stored);
		this.repaint();
		void this.boardTheme.loadInstalledPieceSets().then(() => this.repaint());
	}

	update<K extends keyof AppPreferences>(key: K, value: AppPreferences[K]): void {
		const next = { ...this.draft(), [key]: value };
		if (preferencesEqual(next, this.draft())) return;

		this.draft.set(next);
		this.repaint();
	}

	resetToDefaults(): void {
		if (this.atDefaults()) return;
		this.draft.set(DEFAULT_PREFERENCES);
		this.repaint();
	}

	discard(): void {
		if (!this.dirty()) return;
		this.draft.set(this.committed());
		this.repaint();
	}

	save(): void {
		if (!this.dirty()) return;

		const next = this.draft();
		this.committed.set(next);
		this.write(next);
	}

	private repaint(): void {
		const current = this.draft();
		this.boardTheme.apply(current.boardTheme, current.pieceSet);
	}

	private read(): AppPreferences {
		try {
			const stored = localStorage.getItem(STORAGE_KEY);
			return stored ? normalisePreferences(JSON.parse(stored)) : DEFAULT_PREFERENCES;
		} catch {
			return DEFAULT_PREFERENCES;
		}
	}

	private write(value: AppPreferences): void {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
		} catch {
			// Private mode, or the quota is full: preferences stay in memory for this session.
		}
	}
}
