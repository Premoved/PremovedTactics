// PremovedTactics' service worker: makes the site installable and keeps the app on the device, so Practice
// works without a connection. tools/build-sw.mjs writes the build's version and file list in at build time.
// The puzzles kept for offline use are saved by the app itself (OfflineStore), not here.

const VERSION = 'dev';
const FILES = [];

const APP_CACHE = `tactics-app-${VERSION}`;
/** Also written by the app (OfflineStore saves the engine the player uses). Kept across versions. */
const ENGINE_CACHE = 'tactics-engine';
const KEPT = new Set([APP_CACHE, ENGINE_CACHE, 'tactics-puzzles-v1']);

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(APP_CACHE);
			// "reload": the server's copy, not one the browser kept from the previous version.
			await cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })));
			await self.skipWaiting();
		})(),
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) {
				if (!KEPT.has(name)) await caches.delete(name);
			}
			await self.clients.claim();
		})(),
	);
});

self.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	const path = url.pathname;

	// Pages: the newest from the server when online; the saved one offline.
	if (request.mode === 'navigate') {
		event.respondWith(page(request));
		return;
	}
	if (path.startsWith('/engine/')) {
		event.respondWith(cacheFirst(request, ENGINE_CACHE));
		return;
	}
	if (FILES.includes(path)) {
		event.respondWith(cacheFirst(request, APP_CACHE));
	}
	// Everything else (puzzle files, the weekly ladder, licences) goes to the network as usual.
});

async function page(request) {
	try {
		return await fetch(request);
	} catch (error) {
		const saved = await caches.match('/', { cacheName: APP_CACHE });
		if (saved) return saved;
		throw error;
	}
}

async function cacheFirst(request, name) {
	const cache = await caches.open(name);
	const saved = await cache.match(request, { ignoreSearch: true });
	if (saved) return saved;
	const response = await fetch(request);
	if (response.ok) await cache.put(request, response.clone());
	return response;
}
