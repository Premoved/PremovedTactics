import { Injectable, inject } from '@angular/core';
import { PREMOVED_API } from '../config/premoved';
import { SessionService } from '../config/session.service';

export interface RatedEntry {
	readonly username: string;
	readonly rating: number;
	/** Shown with a question mark, as on the player's own pages. */
	readonly provisional: boolean;
}

/** Time spent solving, as History counts it. */
export interface ActiveEntry {
	readonly username: string;
	readonly ms: number;
}

/** Each already in the server's order. */
export interface Leaderboards {
	readonly highestRated: readonly RatedEntry[];
	readonly mostActive: readonly ActiveEntry[];
}

/** Only players who chose to appear; ties in rating go by the share of rated puzzles solved. */
@Injectable({ providedIn: 'root' })
export class LeaderboardService {
	private readonly session = inject(SessionService);

	/** Null when the API cannot be reached. */
	async list(): Promise<Leaderboards | null> {
		if (!PREMOVED_API) return null;
		try {
			const response = await fetch(`${PREMOVED_API}/tactics/leaderboard`);
			if (!response.ok) return null;
			const body = (await response.json()) as Partial<Leaderboards> | null;
			if (!Array.isArray(body?.highestRated) || !Array.isArray(body?.mostActive)) return null;
			return { highestRated: body.highestRated.filter(isRated), mostActive: body.mostActive.filter(isActive) };
		} catch {
			return null;
		}
	}

	/** Null when it cannot be read. */
	async joined(): Promise<boolean | null> {
		const response = await this.session.request('/tactics/leaderboard/me').catch(() => null);
		if (!response?.ok) return null;
		const body = (await response.json()) as { joined?: unknown };
		return body.joined === true;
	}

	async setJoined(joined: boolean): Promise<boolean> {
		const response = await this.session
			.request('/tactics/leaderboard/me', { method: 'PUT', body: JSON.stringify({ joined }) })
			.catch(() => null);
		return !!response?.ok;
	}
}

function isRated(value: unknown): value is RatedEntry {
	const entry = value as RatedEntry;
	return (
		!!entry &&
		typeof entry.username === 'string' &&
		typeof entry.rating === 'number' &&
		typeof entry.provisional === 'boolean'
	);
}

function isActive(value: unknown): value is ActiveEntry {
	const entry = value as ActiveEntry;
	return !!entry && typeof entry.username === 'string' && typeof entry.ms === 'number';
}
