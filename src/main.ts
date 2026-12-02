import { isDevMode } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => console.error(err));

// The service worker (public/sw.js) makes the site installable and keeps the app for use offline.
if ('serviceWorker' in navigator && !isDevMode()) {
	window.addEventListener('load', () => {
		navigator.serviceWorker.register('sw.js').catch((error: unknown) => console.warn('PremovedTactics: no service worker.', error));
	});
}
