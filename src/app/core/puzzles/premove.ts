import { Color, Key, Piece, Pieces, Role } from '@lichess-org/chessground/types';

/**
 * Premove geometry, as on chess.com and Lichess: a premove may go to any square its piece could reach
 * on an empty board, because the opponent's reply can still open the way or bring a piece to capture.
 * Pawns may premove diagonally at any time; the king may premove castling while its rook is home.
 */

const FILES = 'abcdefgh';

function key(file: number, rank: number): Key {
	return `${FILES[file]}${rank + 1}` as Key;
}

function pos(square: Key): [number, number] {
	return [FILES.indexOf(square[0]), Number(square[1]) - 1];
}

function inside(file: number, rank: number): boolean {
	return file >= 0 && file < 8 && rank >= 0 && rank < 8;
}

function rays(file: number, rank: number, directions: readonly (readonly [number, number])[]): Key[] {
	const out: Key[] = [];
	for (const [df, dr] of directions) {
		let f = file + df;
		let r = rank + dr;
		while (inside(f, r)) {
			out.push(key(f, r));
			f += df;
			r += dr;
		}
	}
	return out;
}

function steps(file: number, rank: number, deltas: readonly (readonly [number, number])[]): Key[] {
	return deltas.filter(([df, dr]) => inside(file + df, rank + dr)).map(([df, dr]) => key(file + df, rank + dr));
}

const ROOK_DIRS = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1],
] as const;
const BISHOP_DIRS = [
	[1, 1],
	[1, -1],
	[-1, 1],
	[-1, -1],
] as const;
const KNIGHT = [
	[1, 2],
	[2, 1],
	[2, -1],
	[1, -2],
	[-1, -2],
	[-2, -1],
	[-2, 1],
	[-1, 2],
] as const;
const KING = [...ROOK_DIRS, ...BISHOP_DIRS];

function destsFor(square: Key, piece: Piece, pieces: Pieces): Key[] {
	const [file, rank] = pos(square);
	switch (piece.role) {
		case 'pawn': {
			const dir = piece.color === 'white' ? 1 : -1;
			const start = piece.color === 'white' ? 1 : 6;
			const out = steps(file, rank, [
				[0, dir],
				[-1, dir],
				[1, dir],
			]);
			if (rank === start) out.push(key(file, rank + 2 * dir));
			return out;
		}
		case 'knight':
			return steps(file, rank, KNIGHT);
		case 'bishop':
			return rays(file, rank, BISHOP_DIRS);
		case 'rook':
			return rays(file, rank, ROOK_DIRS);
		case 'queen':
			return rays(file, rank, [...ROOK_DIRS, ...BISHOP_DIRS]);
		case 'king': {
			const out = steps(file, rank, KING);
			const home = piece.color === 'white' ? 0 : 7;
			if (file === 4 && rank === home) {
				const rook = (f: number) => {
					const p = pieces.get(key(f, home));
					return p?.role === 'rook' && p.color === piece.color;
				};
				if (rook(7)) out.push(key(6, home));
				if (rook(0)) out.push(key(2, home));
			}
			return out;
		}
	}
}

/** Every square each of the solver's pieces may premove to. */
export function premoveDests(pieces: Pieces, color: Color): Map<Key, Key[]> {
	const dests = new Map<Key, Key[]>();
	for (const [square, piece] of pieces) {
		if (piece.color !== color) continue;
		const targets = destsFor(square, piece, pieces);
		if (targets.length) dests.set(square, targets);
	}
	return dests;
}

export function isPromotion(piece: Piece | undefined, dest: Key): boolean {
	return piece?.role === 'pawn' && (dest[1] === '8' || dest[1] === '1');
}

const LETTER: Readonly<Record<Role, string>> = {
	king: 'K',
	queen: 'Q',
	rook: 'R',
	bishop: 'B',
	knight: 'N',
	pawn: '',
};

export const PROMOTION_ROLES: readonly Role[] = ['queen', 'knight', 'rook', 'bishop'];

export function roleLetter(role: Role): string {
	return LETTER[role] || 'P';
}

/**
 * How a premove reads on the scoresheet before the line is checked. Check signs are left out: they
 * depend on the replies, which the solver has not seen yet.
 */
export function premoveLabel(orig: Key, dest: Key, piece: Piece, before: Pieces, promotion?: Role): string {
	const target = before.get(dest);
	if (piece.role === 'king' && orig[0] === 'e' && (dest[0] === 'g' || dest[0] === 'c') && orig[1] === dest[1]) {
		return dest[0] === 'g' ? 'O-O' : 'O-O-O';
	}
	// A pawn going straight never captures, even onto a piece that may have left by then.
	const capture =
		piece.role === 'pawn' ? orig[0] !== dest[0] : Boolean(target && target.color !== piece.color);
	if (piece.role === 'pawn') {
		const base = capture ? `${orig[0]}x${dest}` : dest;
		return promotion ? `${base}=${LETTER[promotion]}` : base;
	}
	return `${LETTER[piece.role]}${capture ? 'x' : ''}${dest}`;
}

export function uciOf(orig: Key, dest: Key, promotion?: Role): string {
	const letter = promotion ? (promotion === 'knight' ? 'n' : promotion[0]) : '';
	return `${orig}${dest}${letter}`;
}
