import { isDevMode } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => console.error(err));

// The service worker (public/sw.js) makes the site installable and keeps the app for use offline.
if ('serviceWorker' in navigator && !isDevMode()) {
	window.addEventListener('load', () => {
		navigator.serviceWorker
			.register('sw.js')
			.then((registration) => {
				// An app left open for days asks again whenever it comes back on screen.
				document.addEventListener('visibilitychange', () => {
					if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
				});
			})
			.catch((error: unknown) => console.warn('PremovedTactics: no service worker.', error));

		// A running installed app keeps the old version: it reloads when next in the background.
		const standalone =
			window.matchMedia('(display-mode: standalone)').matches ||
			(navigator as { standalone?: boolean }).standalone === true;
		const hadVersion = !!navigator.serviceWorker.controller;
		let updated = false;
		navigator.serviceWorker.addEventListener('controllerchange', () => (updated = hadVersion));
		document.addEventListener('visibilitychange', () => {
			if (standalone && updated && document.visibilityState === 'hidden') location.reload();
		});
	});
}
