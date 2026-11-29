import { Chess } from 'chess.js';
import { Key, Role } from '@lichess-org/chessground/types';
import { Puzzle, Side, solutionLength } from './puzzle.model';

export interface EnteredMove {
	readonly orig: Key;
	readonly dest: Key;
	readonly promotion?: Role;
	readonly uci: string;
	/** As written on the scoresheet while the line is being entered. */
	readonly label: string;
}

/** One half-move of the solution, with the position after it. */
export interface LinePly {
	readonly uci: string;
	readonly san: string;
	readonly fen: string;
	readonly side: Side;
	readonly lastMove: readonly [Key, Key];
	readonly check: boolean;
}

export interface PreparedPuzzle {
	/** The position the solver sees, after the opponent's setup move. */
	readonly startFen: string;
	readonly initialFen: string;
	readonly setup: LinePly;
	readonly side: Side;
	readonly length: number;
	/** Full-move number of the solver's first move. */
	readonly firstMoveNumber: number;
	/** Every ply of the solution after the setup move. */
	readonly line: readonly LinePly[];
}

export type CellState = 'ok' | 'wrong' | 'missing' | 'solution' | 'pending' | 'empty';

export interface Verdict {
	readonly solved: boolean;
	/** Index (in the solver's moves) of the first wrong or missing move; null when solved. */
	readonly failedAt: number | null;
	/** Solved with a different move that also mates. */
	readonly alternativeMate: boolean;
	/** The solver's moves that were checked against the position, as SAN. */
	readonly playedSan: readonly string[];
	/** The move entered where the line went wrong, if one was entered there. */
	readonly wrong: EnteredMove | null;
}

function toKey(square: string): Key {
	return square as Key;
}

function applyUci(chess: Chess, uci: string): LinePly {
	const side: Side = chess.turn() === 'w' ? 'white' : 'black';
	const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
	return {
		uci,
		san: move.san,
		fen: chess.fen(),
		side,
		lastMove: [toKey(move.from), toKey(move.to)],
		check: chess.inCheck(),
	};
}

export function prepare(puzzle: Puzzle): PreparedPuzzle {
	const chess = new Chess(puzzle.fen);
	const setup = applyUci(chess, puzzle.moves[0]);
	const side: Side = chess.turn() === 'w' ? 'white' : 'black';
	const firstMoveNumber = chess.moveNumber();
	const startFen = chess.fen();
	const line = puzzle.moves.slice(1).map((uci) => applyUci(chess, uci));
	return { startFen, initialFen: puzzle.fen, setup, side, length: solutionLength(puzzle), firstMoveNumber, line };
}

/** "24." for White, "24…" for Black, for the solver's move at this index. */
export function moveNumberLabel(prepared: PreparedPuzzle, index: number): string {
	const number = prepared.firstMoveNumber + index;
	return prepared.side === 'white' ? `${number}.` : `${number}…`;
}

/**
 * Checks the entered line against the position, replying with the solution's moves. A move other than
 * the solution's is accepted only if it mates on the spot, as on Lichess.
 */
export function judge(puzzle: Puzzle, prepared: PreparedPuzzle, entered: readonly EnteredMove[]): Verdict {
	const chess = new Chess(prepared.startFen);
	const playedSan: string[] = [];
	const solution = puzzle.moves.slice(1);

	for (let index = 0; index < prepared.length; index++) {
		const expected = solution[index * 2];
		const mine = entered[index];
		if (!mine) {
			return { solved: false, failedAt: index, alternativeMate: false, playedSan, wrong: null };
		}

		if (normaliseUci(mine.uci, expected) === expected) {
			playedSan.push(applyUci(chess, expected).san);
		} else {
			let mates = false;
			try {
				const move = chess.move({ from: mine.orig, to: mine.dest, promotion: promotionLetter(mine.promotion) });
				mates = chess.isCheckmate();
				if (mates) playedSan.push(move.san);
			} catch {
				// Not legal once the replies are on the board: wrong all the same.
			}
			return mates
				? { solved: true, failedAt: null, alternativeMate: true, playedSan, wrong: null }
				: { solved: false, failedAt: index, alternativeMate: false, playedSan, wrong: mine };
		}

		const reply = solution[index * 2 + 1];
		if (reply) applyUci(chess, reply);
	}

	return { solved: true, failedAt: null, alternativeMate: false, playedSan, wrong: null };
}

// Castling entered by dropping the king on its rook reads e1h1; the database writes e1g1.
function normaliseUci(uci: string, expected: string): string {
	const castles: Readonly<Record<string, string>> = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' };
	const fixed = castles[uci];
	return fixed && fixed === expected ? fixed : uci;
}

function promotionLetter(role: Role | undefined): string | undefined {
	if (!role) return undefined;
	return role === 'knight' ? 'n' : role[0];
}
