/**
 * The Rated mode's rating, as on Lichess: Glicko-2, one puzzle as one game, solved = win, anything else
 * = loss, with Lichess's constants (start 1500, deviation 500, volatility 0.09, tau 0.75, deviation
 * kept between 45 and 500, rating between 600 and 4000). The puzzle's own rating deviation comes from
 * the Lichess database.
 */

export interface PlayerRating {
	readonly rating: number;
	readonly deviation: number;
	readonly volatility: number;
	readonly games: number;
}

export const INITIAL_RATING: PlayerRating = { rating: 1500, deviation: 500, volatility: 0.09, games: 0 };

/** For a puzzle without a deviation in the data. */
const PUZZLE_DEVIATION = 80;
const TAU = 0.75;
const SCALE = 173.7178;
const MIN_DEVIATION = 45;
const MAX_DEVIATION = 500;
const MIN_RATING = 600;
const MAX_RATING = 4000;

export function ratePuzzle(
	player: PlayerRating,
	puzzleRating: number,
	solved: boolean,
	puzzleDeviation = PUZZLE_DEVIATION,
): PlayerRating {
	const mu = (player.rating - 1500) / SCALE;
	const phi = player.deviation / SCALE;
	const sigma = player.volatility;

	const muJ = (puzzleRating - 1500) / SCALE;
	const phiJ = puzzleDeviation / SCALE;
	const g = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
	const expected = 1 / (1 + Math.exp(-g * (mu - muJ)));
	const score = solved ? 1 : 0;

	const v = 1 / (g * g * expected * (1 - expected));
	const delta = v * g * (score - expected);

	// Volatility: the Illinois iteration from Glickman's paper.
	const a = Math.log(sigma * sigma);
	const f = (x: number) => {
		const ex = Math.exp(x);
		const top = ex * (delta * delta - phi * phi - v - ex);
		const bottom = 2 * Math.pow(phi * phi + v + ex, 2);
		return top / bottom - (x - a) / (TAU * TAU);
	};
	let lo = a;
	let hi: number;
	if (delta * delta > phi * phi + v) {
		hi = Math.log(delta * delta - phi * phi - v);
	} else {
		let k = 1;
		while (f(a - k * TAU) < 0) k++;
		hi = a - k * TAU;
	}
	let fLo = f(lo);
	let fHi = f(hi);
	for (let i = 0; i < 100 && Math.abs(hi - lo) > 1e-6; i++) {
		const next = lo + ((lo - hi) * fLo) / (fHi - fLo);
		const fNext = f(next);
		if (fNext * fHi <= 0) {
			lo = hi;
			fLo = fHi;
		} else {
			fLo /= 2;
		}
		hi = next;
		fHi = fNext;
	}
	const newSigma = Math.exp(lo / 2);

	const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
	const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
	const newMu = mu + newPhi * newPhi * g * (score - expected);

	return {
		rating: Math.min(MAX_RATING, Math.max(MIN_RATING, Math.round(newMu * SCALE + 1500))),
		deviation: Math.min(MAX_DEVIATION, Math.max(MIN_DEVIATION, newPhi * SCALE)),
		volatility: newSigma,
		games: player.games + 1,
	};
}

/** A rating is provisional while its deviation is 110 or more, as on Lichess. */
export function isProvisional(player: PlayerRating): boolean {
	return player.deviation >= 110;
}
