import { Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ThemeService, ThemeName } from '../../core/services/theme.service';
import { PreferencesStore } from '../../core/services/preferences.store';
import { BoardThemeService } from '../../core/board/board-theme.service';
import { BOARD_THEMES, BoardTheme } from '../../core/board/board-themes';
import { pieceSetFor } from '../../core/board/piece-sets';
import { ARROW_PALETTE, ARROW_SLOTS, MoveDestStyle } from '../../core/models/preferences.model';
import { MoveSoundService } from '../../core/sound/move-sound.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { HistoryStore } from '../../core/puzzles/history.store';
import {
	ACCOUNT_URL,
	CONTACT_EMAIL,
	LICENSE_URL,
	PRIVACY_URL,
	SOURCE_CODE_URL,
	TERMS_URL,
	THIRD_PARTY_URL,
	signInUrl,
} from '../../core/config/premoved';
import { environment } from '../../../environments/environment';
import { SessionService } from '../../core/config/session.service';
import { SettingsPreviewComponent } from './settings-preview.component';

// PremovedPrep's Preferences section, with the board options Tactics uses and two of its own.
@Component({
	selector: 'app-settings-page',
	standalone: true,
	imports: [NgTemplateOutlet, SettingsPreviewComponent],
	templateUrl: './settings-page.component.html',
	styleUrl: './settings-page.component.scss',
})
export class SettingsPageComponent {
	readonly theme = inject(ThemeService);
	readonly prefs = inject(PreferencesStore);
	readonly viewport = inject(ViewportService);
	readonly history = inject(HistoryStore);
	private readonly boardTheme = inject(BoardThemeService);
	private readonly sounds = inject(MoveSoundService);

	readonly boardThemes = BOARD_THEMES.map((board) => ({ ...board, swatch: boardSwatch(board) }));
	readonly pieceSets = computed(() => this.boardTheme.installedPieceSets().map(pieceSetFor));
	readonly soundInstalled = this.sounds.available;

	readonly session = inject(SessionService);
	readonly arrowSlots = ARROW_SLOTS;
	readonly palette = ARROW_PALETTE;
	readonly accountUrl = ACCOUNT_URL;
	readonly termsUrl = TERMS_URL;
	readonly privacyUrl = PRIVACY_URL;
	readonly thirdPartyUrl = THIRD_PARTY_URL;
	readonly licenseUrl = LICENSE_URL;
	readonly contactEmail = CONTACT_EMAIL;
	readonly sourceCodeUrl = SOURCE_CODE_URL;
	readonly supportUrl = environment.supportUrl;

	setTheme(theme: ThemeName): void {
		this.theme.set(theme);
	}

	choosePieceSet(id: string): void {
		this.prefs.update('pieceSet', id);
	}

	chooseBoardTheme(id: string): void {
		this.prefs.update('boardTheme', id);
	}

	setCoordinates(shown: boolean): void {
		this.prefs.update('coordinates', shown);
	}

	setMoveDests(style: MoveDestStyle): void {
		this.prefs.update('moveDests', style);
	}

	setSound(on: boolean): void {
		this.prefs.update('sound', on);
		if (on) {
			this.sounds.prime();
		}
	}

	setShowLength(shown: boolean): void {
		this.prefs.update('showLength', shown);
	}

	setAutoNext(on: boolean): void {
		this.prefs.update('autoNext', on);
	}

	resetBoard(): void {
		this.prefs.resetToDefaults();
	}

	saveBoard(): void {
		this.prefs.save();
	}

	chooseArrowColor(slot: number, colour: string): void {
		const next = this.prefs.arrowColors().map((existing, index) => (index === slot ? colour : existing));
		this.prefs.update('arrowColors', next);
	}

	signInUrl(): string {
		return signInUrl(location.href);
	}

	/** Leaving with unsaved choices: the browser's own dialog asks whether to keep them. */
	confirmLeave(): boolean {
		if (!this.prefs.dirty()) return true;
		if (window.confirm('You have unsaved preferences. Save them before leaving?')) {
			this.prefs.save();
		} else {
			this.prefs.discard();
		}
		return true;
	}
}

// Every board swatch is the same crop of a whole board: the texture itself, or the flat colours drawn as
// an 8x8 board, so both kinds show the same number of squares.
function boardSwatch(board: BoardTheme): string {
	if (board.image) {
		return `url(${board.image})`;
	}
	let dark = '';
	for (let row = 0; row < 8; row++) {
		for (let col = (row + 1) % 2; col < 8; col += 2) {
			dark += `M${col} ${row}h1v1h-1z`;
		}
	}
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">` +
		`<rect width="8" height="8" fill="${board.light}"/><path d="${dark}" fill="${board.dark}"/></svg>`;
	return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
