import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { SessionService } from '../../core/config/session.service';
import { NetworkService } from '../../core/offline/network.service';
import { Leaderboards, LeaderboardService } from '../../core/puzzles/leaderboard.service';
import { formatDuration } from '../../core/puzzles/duration';
import { ViewportService } from '../../core/layout/viewport.service';

@Component({
	selector: 'app-leaderboard-page',
	standalone: true,
	templateUrl: './leaderboard-page.component.html',
	styleUrl: './leaderboard-page.component.scss',
})
export class LeaderboardPageComponent {
	private readonly board = inject(LeaderboardService);
	readonly session = inject(SessionService);
	readonly network = inject(NetworkService);
	readonly viewport = inject(ViewportService);

	/** On a phone the two lists share the screen as tabs: the one shown. */
	readonly tab = signal<'rated' | 'active'>('rated');

	readonly boards = signal<Leaderboards | null>(null);
	readonly loading = signal(true);
	/** The signed-in player's choice; null until read (or signed out). */
	readonly joined = signal<boolean | null>(null);
	readonly saving = signal(false);
	readonly saveFailed = signal(false);

	/** The signed-in player's own row, to mark it in the list. */
	readonly mine = computed(() => this.session.user()?.username ?? null);

	readonly duration = formatDuration;

	/** What both lists show instead of players, if anything: offline, loading, failed or empty. */
	readonly state = computed(() => {
		if (!this.network.online()) {
			return 'The leaderboard needs an internet connection. Check your internet connection and try again.';
		}
		const boards = this.boards();
		if (!boards) {
			return this.loading() ? 'Loading…' : 'The leaderboard could not be loaded. Check your connection and try again.';
		}
		return boards.highestRated.length === 0 ? 'No players yet.' : null;
	});

	constructor() {
		effect(() => {
			const online = this.network.online();
			if (online) untracked(() => void this.load());
		});
		effect(() => {
			const user = this.session.user();
			this.joined.set(null);
			if (user) untracked(() => void this.board.joined().then((joined) => this.joined.set(joined)));
		});
	}

	async toggle(event: Event): Promise<void> {
		const box = event.target as HTMLInputElement;
		const joined = box.checked;
		this.saving.set(true);
		this.saveFailed.set(false);
		const saved = await this.board.setJoined(joined);
		this.saving.set(false);
		if (!saved) {
			box.checked = !joined;
			this.saveFailed.set(true);
			return;
		}
		this.joined.set(joined);
		await this.load();
	}

	private async load(): Promise<void> {
		this.loading.set(true);
		this.boards.set(await this.board.list());
		this.loading.set(false);
	}
}
