import { Component, computed, inject, signal } from '@angular/core';
import { OFFLINE_LIMITS_MB, OfflineStore } from '../../core/offline/offline.store';
import { TacticsAppLogoComponent } from '../../shared/logo/tactics-app-logo.component';

// PremovedPrep's App page, for the installed PremovedTactics: how to install it, and how big the puzzle
// set kept for use without a connection is.
@Component({
	selector: 'app-app-page',
	standalone: true,
	imports: [TacticsAppLogoComponent],
	templateUrl: './app-page.component.html',
	styleUrl: './app-page.component.scss',
})
export class AppPageComponent {
	readonly offline = inject(OfflineStore);
	readonly limits = OFFLINE_LIMITS_MB;

	/** Where to install from, when the browser has no install prompt of its own to show. */
	readonly hint = signal<string | null>(null);

	/** How many puzzles are kept on this device for use without a connection, or how far the download is. */
	readonly status = computed(() => {
		const progress = this.offline.progress();
		if (progress) return `Saving puzzles… ${Math.floor((progress.done / Math.max(1, progress.total)) * 100)}%`;
		if (this.offline.limitMb() === 0) return 'No puzzles saved.';
		const set = this.offline.set();
		if (!set) return this.offline.installed() ? 'Saved the next time you are online.' : 'Saved after you install the app.';
		return `${set.puzzles.toLocaleString('en-US')} puzzles saved.`;
	});

	/** The browser's own install prompt when it has one; otherwise where to find Install in this browser. */
	async install(): Promise<void> {
		if (this.offline.canPrompt()) {
			this.hint.set(null);
			await this.offline.install();
			return;
		}
		this.hint.set(installHint());
	}
}

function installHint(): string {
	const agent = navigator.userAgent;
	const ios = /iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	if (ios) return 'In Safari, tap Share, then Add to Home Screen.';
	if (/Android/.test(agent)) return 'Open the browser menu and choose Install app (or Add to Home screen).';
	if (/Edg\//.test(agent) || (/Chrome\//.test(agent) && !/OPR\/|Opera/.test(agent))) {
		return 'Click the install icon at the right end of the address bar, or choose Install in the browser menu.';
	}
	if (/Safari\//.test(agent) && /Macintosh/.test(agent) && !/Chrome\/|Firefox\//.test(agent)) return 'In Safari, choose File, then Add to Dock.';
	return 'If this browser has no Install in its menu, open this page in Chrome or Edge.';
}
