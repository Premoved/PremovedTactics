import { Injectable, signal } from '@angular/core';
import { PREMOVED_API } from './premoved';

export interface PremovedUser {
	readonly username: string;
}

/**
 * Who is signed in to Premoved. The session cookie belongs to premoved.com and is shared by every
 * product; this asks the shared API once. Without the API (until it is live) nobody is signed in.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
	private readonly state = signal<PremovedUser | null>(null);

	readonly user = this.state.asReadonly();

	constructor() {
		if (!PREMOVED_API) return;
		fetch(`${PREMOVED_API}/auth/me`, { credentials: 'include' })
			.then(async (response) => (response.ok ? ((await response.json()) as PremovedUser) : null))
			.then((user) => this.state.set(user && typeof user.username === 'string' ? user : null))
			.catch(() => this.state.set(null));
	}
}
