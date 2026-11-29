import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { HistoryStore } from './core/puzzles/history.store';

@Component({
	selector: 'app-root',
	standalone: true,
	imports: [RouterOutlet],
	template: '<router-outlet></router-outlet>',
})
export class App {
	constructor() {
		// Created on every page, so a signed-in account's rating, history and ladder load wherever the visit starts.
		inject(HistoryStore);
	}
}
