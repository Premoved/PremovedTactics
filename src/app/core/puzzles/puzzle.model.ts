export type Side = 'white' | 'black';

/** Where a puzzle sits in public/puzzles: length bucket, rating band, chunk file. */
export interface PuzzleRef {
	readonly length: number;
	readonly band: number;
	readonly chunk: number;
}

export interface Puzzle {
	readonly id: string;
	/** The position before the opponent's setup move, as in the Lichess puzzle database. */
	readonly fen: string;
	/** UCI moves: the setup move, then the solver and the opponent in turn, ending on the solver. */
	readonly moves: readonly string[];
	readonly rating: number;
	readonly popular: boolean;
	readonly themes: readonly string[];
	/** Path on lichess.org of the game the puzzle comes from, e.g. "game/abcd1234#33". */
	readonly game: string;
	readonly opening: string;
	/**
	 * A: every opponent move is the only legal one. B: the same premoves mate against any defence.
	 * C: the same premoves stay legal against any defence and keep the win, checked with Stockfish.
	 */
	readonly tier: 'A' | 'B' | 'C';
	/** The puzzle's rating deviation on Lichess. */
	readonly deviation: number;
	readonly ref: PuzzleRef;
}

/** One line of a chunk file, as tools/build_puzzle_data.py writes it. */
export type PuzzleRecord = [string, string, string, number, number, string, string, string, string, number?];

export function puzzleFromRecord(record: PuzzleRecord, ref: PuzzleRef): Puzzle {
	const [id, fen, moves, rating, popular, themes, game, opening, tier, deviation] = record;
	return {
		id,
		fen,
		moves: moves.split(' '),
		rating,
		popular: popular === 1,
		themes: themes ? themes.split(' ') : [],
		game,
		opening,
		tier: tier === 'B' || tier === 'C' ? tier : 'A',
		deviation: deviation ?? 80,
		ref,
	};
}

/** The number of moves the solver has to find. */
export function solutionLength(puzzle: Puzzle): number {
	return Math.ceil((puzzle.moves.length - 1) / 2);
}

export function lengthBucket(length: number): number {
	return Math.min(Math.max(length, 2), 5);
}

export function refKey(ref: PuzzleRef): string {
	return `${ref.length}-${ref.band}-${ref.chunk}`;
}

export function parseRefKey(key: string | null | undefined): PuzzleRef | null {
	const parts = (key ?? '').split('-').map(Number);
	if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) return null;
	return { length: parts[0], band: parts[1], chunk: parts[2] };
}

const THEME_NAMES: Readonly<Record<string, string>> = {
	mateIn1: 'Mate in 1',
	mateIn2: 'Mate in 2',
	mateIn3: 'Mate in 3',
	mateIn4: 'Mate in 4',
	mateIn5: 'Mate in 5',
	oneMove: 'One move',
	short: 'Short',
	long: 'Long',
	veryLong: 'Very long',
	backRankMate: 'Back rank mate',
	smotheredMate: 'Smothered mate',
	hookMate: 'Hook mate',
	anastasiaMate: "Anastasia's mate",
	arabianMate: 'Arabian mate',
	bodenMate: "Boden's mate",
	doubleBishopMate: 'Double bishop mate',
	dovetailMate: 'Dovetail mate',
	killBoxMate: 'Kill box mate',
	vukovicMate: 'Vuković mate',
	balestraMate: 'Balestra mate',
	triangleMate: 'Triangle mate',
	blindSwineMate: 'Blind swine mate',
	cornerMate: 'Corner mate',
	exposedKing: 'Exposed king',
	kingsideAttack: 'Kingside attack',
	queensideAttack: 'Queenside attack',
	advancedPawn: 'Advanced pawn',
	discoveredAttack: 'Discovered attack',
	discoveredCheck: 'Discovered check',
	doubleCheck: 'Double check',
	hangingPiece: 'Hanging piece',
	trappedPiece: 'Trapped piece',
	xRayAttack: 'X-ray attack',
	enPassant: 'En passant',
	underPromotion: 'Underpromotion',
	quietMove: 'Quiet move',
	defensiveMove: 'Defensive move',
	capturingDefender: 'Capturing the defender',
	rookEndgame: 'Rook endgame',
	queenEndgame: 'Queen endgame',
	bishopEndgame: 'Bishop endgame',
	knightEndgame: 'Knight endgame',
	pawnEndgame: 'Pawn endgame',
	queenRookEndgame: 'Queen and rook endgame',
	attackingF2F7: 'Attacking f2/f7',
	intermezzo: 'Intermezzo',
	zugzwang: 'Zugzwang',
};

export function themeName(theme: string): string {
	const known = THEME_NAMES[theme];
	if (known) return known;
	const words = theme.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Themes that only describe the length or the phase are left out of the list shown after solving. */
export function shownThemes(puzzle: Puzzle): readonly string[] {
	const hidden = new Set(['short', 'long', 'veryLong', 'oneMove', 'opening', 'middlegame', 'endgame', 'master', 'masterVsMaster', 'superGM', 'crushing', 'advantage', 'equality', 'mate']);
	return puzzle.themes.filter((theme) => !hidden.has(theme));
}

export function phaseName(puzzle: Puzzle): string | null {
	for (const phase of ['opening', 'middlegame', 'endgame'] as const) {
		if (puzzle.themes.includes(phase)) return phase.charAt(0).toUpperCase() + phase.slice(1);
	}
	return null;
}
