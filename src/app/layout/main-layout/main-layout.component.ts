import { Component, DestroyRef, HostListener, computed, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { NavigationEnd, NavigationStart, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ThemeService } from '../../core/services/theme.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { TacticsLogoComponent } from '../../shared/logo/tactics-logo.component';
import { TacticsAppLogoComponent } from '../../shared/logo/tactics-app-logo.component';
import { environment } from '../../../environments/environment';
import { TacticsHistoryLogoComponent } from '../../shared/logo/tactics-history-logo.component';
import { TacticsLeaderboardLogoComponent } from '../../shared/logo/tactics-leaderboard-logo.component';
import { TacticsLadderLogoComponent } from '../../shared/logo/tactics-ladder-logo.component';
import { TacticsPuzzleLogoComponent } from '../../shared/logo/tactics-puzzle-logo.component';
import { ACCOUNT_URL, TERMS_URL, signInUrl, signOutUrl } from '../../core/config/premoved';
import { SessionService } from '../../core/config/session.service';
import { fitOnScreen } from '../../core/browser/menu-placement';
import { OfflineStore } from '../../core/offline/offline.store';

interface NavContextMenu {
	readonly path: string;
	readonly x: number;
	readonly y: number;
}

const NAV_MENU_FOOTPRINT = { width: 176, height: 44 };

interface RailTooltip {
	readonly text: string;
	readonly x: number;
	readonly y: number;
}

// The shell of PremovedPrep's MainLayoutComponent: the same sidebar, rail tooltips, collapse handle and
// mobile drawer, with Tactics' own pages. Account and sign-in come with the shared backend.
@Component({
	selector: 'app-main-layout',
	standalone: true,
	imports: [
		NgTemplateOutlet,
		RouterLink,
		RouterLinkActive,
		RouterOutlet,
		TacticsLogoComponent,
		TacticsAppLogoComponent,
		TacticsPuzzleLogoComponent,
		TacticsLadderLogoComponent,
		TacticsHistoryLogoComponent,
		TacticsLeaderboardLogoComponent,
	],
	templateUrl: './main-layout.component.html',
	styleUrl: './main-layout.component.css',
})
export class MainLayoutComponent {
	readonly theme = inject(ThemeService);
	readonly viewport = inject(ViewportService);
	private readonly router = inject(Router);
	readonly collapsed = signal(false);

	readonly supportUrl = environment.supportUrl;
	readonly session = inject(SessionService);
	private readonly offline = inject(OfflineStore);

	private readonly url = signal(this.router.url);

	/** The menu entry to highlight: a ladder puzzle is played on /puzzles but belongs to the ladder. */
	readonly section = computed(() => {
		const url = this.url();
		const path = url.split(/[?#]/)[0];
		if (path.startsWith('/ladder') || (path.startsWith('/puzzles') && /[?&]ladder=/.test(url))) return 'ladder';
		if (path.startsWith('/puzzles')) return 'puzzles';
		return null;
	});
	readonly accountUrl = ACCOUNT_URL;
	readonly termsUrl = TERMS_URL;

	/** premoved.com signs in and out for every product, then sends the user back to this page. */
	signInUrl(): string {
		return signInUrl(location.href);
	}

	signOutUrl(): string {
		return signOutUrl(location.href);
	}
	readonly railTooltip = signal<RailTooltip | null>(null);

	showRailTooltip(event: Event): void {
		if (!this.collapsed()) return;
		const el = event.currentTarget as HTMLElement;
		const text = el.dataset['tooltip']?.trim() || el.querySelector('.nav-label')?.textContent?.trim();
		if (!text) return;

		const rect = el.getBoundingClientRect();
		this.railTooltip.set({ text, x: rect.right + 10, y: rect.top + rect.height / 2 });
	}

	hideRailTooltip(): void {
		this.railTooltip.set(null);
	}

	readonly toggleOffset = signal<number | null>(null);
	readonly dragging = signal(false);
	private dragStartY = 0;
	private dragMoved = false;

	toggleSidebar(): void {
		this.collapsed.update((v) => !v);
	}

	startDrag(event: PointerEvent): void {
		event.preventDefault();
		this.dragging.set(true);
		this.dragMoved = false;
		this.dragStartY = event.clientY;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	onDrag(event: PointerEvent, sidebarEl: HTMLElement): void {
		if (!this.dragging()) return;
		if (Math.abs(event.clientY - this.dragStartY) > 3) {
			this.dragMoved = true;
		}
		const rect = sidebarEl.getBoundingClientRect();
		const y = Math.min(Math.max(event.clientY - rect.top, 16), rect.height - 32);
		this.toggleOffset.set(y);
	}

	stopDrag(): void {
		if (!this.dragging()) return;
		this.dragging.set(false);
		if (!this.dragMoved) {
			this.toggleSidebar();
		}
	}

	private readonly drawerOpen = signal(false);

	readonly drawerVisible = computed(() => this.viewport.isMobile() && this.drawerOpen());

	constructor() {
		const navigation = this.router.events.subscribe((event) => {
			if (event instanceof NavigationStart || event instanceof NavigationEnd) {
				this.drawerOpen.set(false);
			}
			if (event instanceof NavigationEnd) this.url.set(event.urlAfterRedirects);
		});
		inject(DestroyRef).onDestroy(() => navigation.unsubscribe());

		effect(() => {
			document.body.style.overflow = this.drawerVisible() ? 'hidden' : '';
		});
	}

	toggleDrawer(): void {
		this.drawerOpen.update((open) => !open);
	}

	closeDrawer(): void {
		this.drawerOpen.set(false);
	}

	@HostListener('document:keydown.escape')
	onEscape(): void {
		this.closeDrawer();
	}

	/** PremovedPrep's own right-click menu on the menu links: "Open in new tab". */
	readonly navContextMenu = signal<NavContextMenu | null>(null);

	onNavContextMenu(event: MouseEvent, path: string): void {
		// In the installed app a new tab would open in the browser, outside the app: no such menu there.
		if (this.offline.installed()) return;
		event.preventDefault();
		// Stops the document:click listener below from closing this menu the instant it opens.
		event.stopPropagation();
		const at = fitOnScreen(event.clientX, event.clientY, NAV_MENU_FOOTPRINT);
		this.navContextMenu.set({ path, x: at.x, y: at.y });
	}

	openNavInNewTab(): void {
		const menu = this.navContextMenu();
		this.closeNavContextMenu();
		if (menu) {
			window.open(menu.path, '_blank', 'noopener');
		}
	}

	@HostListener('document:click')
	@HostListener('document:contextmenu')
	@HostListener('window:blur')
	closeNavContextMenu(): void {
		this.navContextMenu.set(null);
	}
}
