import { Component, computed, inject, signal } from '@angular/core';
import { OFFLINE_LIMITS_MB, OfflineStore } from '../../core/offline/offline.store';
import { TacticsAppLogoComponent } from '../../shared/logo/tactics-app-logo.component';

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

	/** When the browser has no install prompt of its own. */
	readonly hint = signal<InstallHint | null>(null);

	readonly status = computed(() => {
		const progress = this.offline.progress();
		if (progress) return `Saving puzzles… ${Math.floor((progress.done / Math.max(1, progress.total)) * 100)}%`;
		if (this.offline.limitMb() === 0) return 'No puzzles saved.';
		const set = this.offline.set();
		if (!set)
			return this.offline.installed() ? 'Saved the next time you are online.' : 'Saved after you install the app.';
		return `${set.puzzles.toLocaleString('en-US')} puzzles saved.`;
	});

	async install(): Promise<void> {
		if (this.offline.canPrompt()) {
			this.hint.set(null);
			await this.offline.install();
			return;
		}
		this.hint.set(installHint());
	}

	/** Edge and Chrome links may be app links (microsoft-edge:, intent:) a bound href drops. */
	open(link: HintLink, event: Event): void {
		event.preventDefault();
		if (link.external) window.open(link.url, '_blank', 'noopener');
		else location.assign(link.url);
	}
}

interface HintLink {
	readonly label: string;
	readonly url: string;
	readonly external: boolean;
}

/** "before [Edge] or [Chrome] after". */
interface InstallHint {
	readonly before: string;
	readonly links: readonly HintLink[];
	readonly after: string;
}

const CHROME_DOWNLOAD = 'https://www.google.com/chrome/';

function installHint(): InstallHint {
	const agent = navigator.userAgent;
	const page = `${location.origin}/app`;
	const text = (before: string): InstallHint => ({ before, links: [], after: '' });
	const ios = /iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	if (ios) return text('In Safari, tap Share, then Add to Home Screen.');

	const chromium =
		/Edg\//.test(agent) || (/Chrome\//.test(agent) && !/OPR\/|Opera|SamsungBrowser|Firefox\//.test(agent));
	if (/Android/.test(agent)) {
		if (chromium) return text('Open the browser menu and choose Install app (or Add to Home screen).');
		const chrome = `intent://${location.host}/app#Intent;scheme=https;package=com.android.chrome;end`;
		return {
			before: 'This browser cannot install the app. Open this page in ',
			links: [{ label: 'Chrome', url: chrome, external: false }],
			after: '.',
		};
	}
	if (chromium)
		return text('Click the install icon at the right end of the address bar, or choose Install in the browser menu.');
	if (/Safari\//.test(agent) && /Macintosh/.test(agent) && !/Firefox\//.test(agent))
		return text('In Safari, choose File, then Add to Dock.');

	// Edge ships with Windows and opens on this page; Chrome can only be downloaded from here.
	const chrome: HintLink = { label: 'Chrome', url: CHROME_DOWNLOAD, external: true };
	if (/Windows/.test(agent)) {
		return {
			before: 'This browser cannot install the app. Open this page in ',
			links: [{ label: 'Edge', url: `microsoft-edge:${page}`, external: false }, chrome],
			after: '.',
		};
	}
	return { before: 'This browser cannot install the app. Open this page in ', links: [chrome], after: '.' };
}
