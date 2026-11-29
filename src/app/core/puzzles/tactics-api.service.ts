import { Injectable, inject } from '@angular/core';
import { PREMOVED_API } from '../config/premoved';
import { SessionService } from '../config/session.service';
import type { Attempt } from './history.store';
import type { WeekProgress } from './ladder';
import type { PlayerRating } from './rating';
import type { PuzzleRef } from './puzzle.model';

/** What the account holds: the shapes this app already keeps in the browser. */
export interface AccountData {
	readonly rating: PlayerRating;
	readonly attempts: readonly Attempt[];
	readonly ladder: Readonly<Record<string, WeekProgress>>;
}

export interface AttemptRequest {
	readonly clientId: string;
	readonly id: string;
	readonly ref: PuzzleRef;
	readonly puzzleRating: number;
	readonly puzzleDeviation: number | null;
	readonly length: number;
	readonly solved: boolean;
	readonly failedAt: number | null;
	readonly ms: number;
	readonly mode: Attempt['mode'];
}

export interface AttemptResponse {
	readonly attempt: Attempt;
	readonly rating: PlayerRating;
}

type Pending =
	| { readonly user: number; readonly kind: 'attempt'; readonly body: AttemptRequest }
	| { readonly user: number; readonly kind: 'ladder'; readonly week: number; readonly body: WeekProgress };

/** A climb played without an account: sent under this browser's random id, to be counted and nothing else. */
interface PendingAnonymous {
	readonly week: number;
	readonly body: { readonly clientId: string; readonly progress: WeekProgress };
}

const OUTBOX_KEY = 'premovedtactics.outbox';
const ANONYMOUS_OUTBOX_KEY = 'premovedtactics.outbox.anonymous';
/** A random id, made up here and kept here: it names no one, and only keeps one climb a week as one. */
const LADDER_ID_KEY = 'premovedtactics.ladder.id';

/**
 * PremovedTactics on the shared API, for the signed-in account. What could not be sent (offline, the server
 * away) waits in this browser and goes out with the next request or the next visit, for the same account
 * only.
 */
@Injectable({ providedIn: 'root' })
export class TacticsApi {
	private readonly session = inject(SessionService);
	private flushing: Promise<void> | null = null;

	async me(): Promise<AccountData | null> {
		const response = await this.session.request('/tactics/me');
		return response?.ok ? normalise((await response.json()) as AccountData) : null;
	}

	/** Sends a puzzle just played; the answer carries the rating the server worked out. */
	async attempt(user: number, body: AttemptRequest): Promise<AttemptResponse | null> {
		this.enqueue({ user, kind: 'attempt', body });
		await this.flush(user);
		// A drain that was ending as this one was added: one more, for it.
		if (!this.lastAnswer.has(body.clientId) && readOutbox().some((e) => e.kind === 'attempt' && e.body.clientId === body.clientId)) {
			await this.flush(user);
		}
		return this.lastAnswer.get(body.clientId) ?? null;
	}

	/** Saves a week's climb. keepalive: the page may be closing (the time spent on an unsent puzzle). */
	ladder(user: number, week: number, body: WeekProgress, keepalive = false): void {
		this.enqueue({ user, kind: 'ladder', week, body });
		if (keepalive) {
			// The page may not be around for the answer: sent as it is, and kept until a later visit confirms it.
			void this.session
				.request(`/tactics/ladder/${week}`, { method: 'PUT', body: JSON.stringify(body), keepalive: true })
				.catch(() => undefined);
			return;
		}
		// Once more after a drain that was ending as this one was added.
		void this.flush(user).then(() => (readOutbox().some((e) => e.user === user) ? this.flush(user) : undefined));
	}

	private readonly lastAnswer = new Map<string, AttemptResponse>();

	/** A week's climb played without an account, for the week's distribution. */
	anonymousLadder(week: number, progress: WeekProgress): void {
		const entry: PendingAnonymous = { week, body: { clientId: ladderId(), progress: { results: progress.results, ms: progress.ms } } };
		writeAnonymous([...readAnonymous().filter((other) => other.week !== week), entry]);
		// Once more after a drain that was ending as this one was added.
		void this.flushAnonymous().then(() => (readAnonymous().length ? this.flushAnonymous() : undefined));
	}

	private flushingAnonymous: Promise<void> | null = null;

	/** Sends the climbs without an account that are waiting, one at a time. */
	flushAnonymous(): Promise<void> {
		this.flushingAnonymous ??= this.drainAnonymous().finally(() => (this.flushingAnonymous = null));
		return this.flushingAnonymous;
	}

	private async drainAnonymous(): Promise<void> {
		for (;;) {
			const entry = readAnonymous()[0];
			if (!entry) return;
			let response: Response | null;
			try {
				response = await sendAnonymous(entry);
			} catch {
				return; // Unreachable: kept for later.
			}
			if (!response || response.status >= 500 || response.status === 408 || response.status === 429) return;
			// Sent, or refused for good. A newer copy of the same week, added meanwhile, stays to be sent next.
			writeAnonymous(readAnonymous().filter((other) => JSON.stringify(other) !== JSON.stringify(entry)));
		}
	}

	/** Sends what is waiting, in order. Stops at the first failure to reach the server, to retry later. */
	flush(user: number): Promise<void> {
		this.flushing ??= this.drain(user).finally(() => (this.flushing = null));
		return this.flushing;
	}

	private async drain(user: number): Promise<void> {
		for (;;) {
			const next = readOutbox().find((entry) => entry.user === user);
			if (!next) return;
			let response: Response | null;
			try {
				response =
					next.kind === 'attempt'
						? await this.session.request('/tactics/attempts', { method: 'POST', body: JSON.stringify(next.body) })
						: await this.session.request(`/tactics/ladder/${next.week}`, { method: 'PUT', body: JSON.stringify(next.body) });
			} catch {
				return; // Unreachable: kept for later.
			}
			if (!response) return; // Signed out meanwhile: kept for when this account is back.
			if (response.status >= 500 || response.status === 408 || response.status === 429) return;
			if (response.ok && next.kind === 'attempt') {
				const answer = (await response.json()) as AttemptResponse;
				this.lastAnswer.set(next.body.clientId, { attempt: { ...answer.attempt, clientId: next.body.clientId }, rating: answer.rating });
			}
			// Done, or refused for good (a 4xx): either way it leaves the outbox.
			removeFromOutbox(next);
		}
	}

	private enqueue(entry: Pending): void {
		let outbox = readOutbox();
		// Only the newest copy of a week's climb is worth sending.
		if (entry.kind === 'ladder') {
			outbox = outbox.filter((other) => !(other.kind === 'ladder' && other.user === entry.user && other.week === entry.week));
		}
		writeOutbox([...outbox, entry]);
	}
}

function normalise(data: AccountData): AccountData {
	return { rating: data.rating, attempts: data.attempts ?? [], ladder: data.ladder ?? {} };
}

/** The outbox, for when this browser keeps nothing (private mode, storage full): this visit only. */
let memoryOutbox: Pending[] = [];

function readOutbox(): Pending[] {
	try {
		const stored = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]') as unknown;
		return Array.isArray(stored) ? (stored as Pending[]) : [];
	} catch {
		return [...memoryOutbox];
	}
}

function writeOutbox(outbox: readonly Pending[]): void {
	memoryOutbox = [...outbox];
	try {
		if (outbox.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
		else localStorage.removeItem(OUTBOX_KEY);
	} catch {
		// Storage unavailable: kept in memory for this visit.
	}
}

function removeFromOutbox(entry: Pending): void {
	const key = JSON.stringify(entry);
	const outbox = readOutbox();
	const index = outbox.findIndex((other) => JSON.stringify(other) === key);
	if (index >= 0) outbox.splice(index, 1);
	writeOutbox(outbox);
}

function sendAnonymous(entry: PendingAnonymous): Promise<Response | null> {
	if (!PREMOVED_API) return Promise.resolve(null);
	return fetch(`${PREMOVED_API}/tactics/ladder/${entry.week}/anonymous`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(entry.body),
	});
}

let memoryAnonymous: PendingAnonymous[] = [];
let memoryLadderId: string | null = null;

function readAnonymous(): PendingAnonymous[] {
	try {
		const stored = JSON.parse(localStorage.getItem(ANONYMOUS_OUTBOX_KEY) ?? '[]') as unknown;
		return Array.isArray(stored) ? (stored as PendingAnonymous[]) : [];
	} catch {
		return [...memoryAnonymous];
	}
}

function writeAnonymous(outbox: readonly PendingAnonymous[]): void {
	memoryAnonymous = [...outbox];
	try {
		if (outbox.length) localStorage.setItem(ANONYMOUS_OUTBOX_KEY, JSON.stringify(outbox));
		else localStorage.removeItem(ANONYMOUS_OUTBOX_KEY);
	} catch {
		// Storage unavailable: kept in memory for this visit.
	}
}

function ladderId(): string {
	try {
		const stored = localStorage.getItem(LADDER_ID_KEY);
		if (stored) return stored;
		const id = randomId();
		localStorage.setItem(LADDER_ID_KEY, id);
		return id;
	} catch {
		memoryLadderId ??= randomId();
		return memoryLadderId;
	}
}

export function randomId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
