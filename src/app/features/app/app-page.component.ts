import { Component, computed, inject } from '@angular/core';
import { OFFLINE_LIMITS_MB, OfflineStore } from '../../core/offline/offline.store';
import { TacticsAppLogoComponent } from '../../shared/logo/tactics-app-logo.component';

// PremovedPrep's App page, for the installed PremovedTactics: how to install it, and how much of the
// device it may use for puzzles kept for use without a connection.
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

	/** What is kept on this device for use without a connection, or how far the download is. */
	readonly status = computed(() => {
		const progress = this.offline.progress();
		if (progress) return `Saving puzzles… ${Math.floor((progress.done / Math.max(1, progress.total)) * 100)}%`;
		if (this.offline.limitMb() === 0) return 'No puzzles are kept on this device.';
		const set = this.offline.set();
		if (!set) {
			return this.offline.installed() ? 'The puzzles are saved the next time you are online.' : 'The puzzles are saved once the app is installed.';
		}
		const engine = this.offline.engineSaved() ? ', engine included' : '';
		return `${set.puzzles.toLocaleString('en-US')} puzzles saved (about ${Math.round(set.bytes / 1_000_000)} MB)${engine}. New ones replace them every week, when you are online.`;
	});
}
