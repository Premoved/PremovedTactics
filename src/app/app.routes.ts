import { Routes } from '@angular/router';
import { MainLayoutComponent } from './layout/main-layout/main-layout.component';

export const routes: Routes = [
	{
		path: '',
		component: MainLayoutComponent,
		children: [
			{
				path: '',
				pathMatch: 'full',
				loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
				title: 'PremovedTactics',
			},
			{
				path: 'puzzles',
				loadComponent: () => import('./features/puzzles/puzzle-page.component').then((m) => m.PuzzlePageComponent),
				title: 'Puzzles · PremovedTactics',
			},
			{
				path: 'ladder',
				loadComponent: () => import('./features/ladder/ladder-page.component').then((m) => m.LadderPageComponent),
				title: 'Weekly ladder · PremovedTactics',
			},
			{
				path: 'history',
				loadComponent: () => import('./features/history/history-page.component').then((m) => m.HistoryPageComponent),
				title: 'History · PremovedTactics',
			},
			{
				path: 'leaderboard',
				loadComponent: () =>
					import('./features/leaderboard/leaderboard-page.component').then((m) => m.LeaderboardPageComponent),
				title: 'Leaderboard · PremovedTactics',
			},
			{
				path: 'app',
				loadComponent: () => import('./features/app/app-page.component').then((m) => m.AppPageComponent),
				title: 'PremovedTactics App · PremovedTactics',
			},
			{
				path: 'settings',
				loadComponent: () => import('./features/settings/settings-page.component').then((m) => m.SettingsPageComponent),
				title: 'Preferences · PremovedTactics',
				canDeactivate: [(component: { confirmLeave?: () => boolean }) => component.confirmLeave?.() ?? true],
			},
			{ path: '**', redirectTo: '' },
		],
	},
];
