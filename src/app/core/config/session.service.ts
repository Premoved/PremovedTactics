import { Injectable, signal } from '@angular/core';
import { PREMOVED_API } from './premoved';

export interface PremovedUser {
	readonly id: number;
	readonly username: string;
}

interface AuthResponse {
	readonly token: string;
	readonly expiresInSeconds: number;
	readonly user: { readonly id: number; readonly username: string };
}

/** A token this close to its end is renewed before use. */
const RENEW_BEFORE_MS = 60_000;

/**
 * Who is signed in to Premoved. Sign-in happens on premoved.com; its session cookie belongs to the shared
 * API (api.premoved.com) and is sent by every Premoved site, so this asks the API for a short-lived token
 * and renews it when it runs out. Nobody is signed in when the API cannot be reached.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
	private readonly state = signal<PremovedUser | null>(null);
	private token: string | null = null;
	private expiresAt = 0;
	private renewing: Promise<boolean> | null = null;
	/** The API could not be reached at the last try: asked again when the connection comes back. */
	private unreachable = false;

	readonly user = this.state.asReadonly();

	/** False until the first answer about the session: nothing is shown as signed out before it. */
	readonly checked = signal(false);

	/** Settled once it is known whether someone is signed in. */
	readonly ready: Promise<void>;

	constructor() {
		this.ready = (PREMOVED_API ? this.renew().then(() => undefined) : Promise.resolve()).then(() => this.checked.set(true));
		window.addEventListener('online', () => {
			if (PREMOVED_API && this.unreachable && !this.state()) void this.renew();
		});
	}

	/**
	 * A request to the shared API as the signed-in account: null when nobody is signed in. Throws when
	 * the API cannot be reached.
	 */
	async request(path: string, init: RequestInit = {}): Promise<Response | null> {
		if (!PREMOVED_API) return null;
		if (!this.token || Date.now() > this.expiresAt - RENEW_BEFORE_MS) {
			if (!(await this.renew())) return null;
		}
		let response = await this.send(path, init);
		if (response.status === 401) {
			if (!(await this.renew())) return null;
			response = await this.send(path, init);
		}
		return response;
	}

	private send(path: string, init: RequestInit): Promise<Response> {
		const headers = new Headers(init.headers);
		headers.set('Authorization', `Bearer ${this.token}`);
		if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
		return fetch(`${PREMOVED_API}${path}`, { ...init, headers });
	}

	/** The API could not be reached at the last try (offline): nothing is known about the session. */
	isUnreachable(): boolean {
		return this.unreachable;
	}

	/** One renewal at a time, however many requests are waiting for it. */
	private renew(): Promise<boolean> {
		this.renewing ??= fetch(`${PREMOVED_API}/auth/refresh`, { method: 'POST', credentials: 'include' })
			.then(async (response) => {
				this.unreachable = false;
				if (!response.ok) {
					this.signedOut();
					return false;
				}
				const body = (await response.json()) as AuthResponse;
				this.token = body.token;
				this.expiresAt = Date.now() + body.expiresInSeconds * 1000;
				this.state.set({ id: body.user.id, username: body.user.username });
				return true;
			})
			.catch(() => {
				// Unreachable: nothing is known about the session, so nobody is treated as signed in.
				this.unreachable = true;
				if (!this.token) this.signedOut();
				return false;
			})
			.finally(() => (this.renewing = null));
		return this.renewing;
	}

	private signedOut(): void {
		this.token = null;
		this.expiresAt = 0;
		this.state.set(null);
	}
}
