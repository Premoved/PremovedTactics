import { Injectable, signal } from '@angular/core';

/** Whether the device has a connection, as the browser reports it. */
@Injectable({ providedIn: 'root' })
export class NetworkService {
	readonly online = signal(navigator.onLine);

	constructor() {
		window.addEventListener('online', () => this.online.set(true));
		window.addEventListener('offline', () => this.online.set(false));
	}
}
