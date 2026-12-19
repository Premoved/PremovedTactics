import { Piece, Pieces } from '@lichess-org/chessground/types';
import { premoveLabel, uciOf } from './premove';

const pawn: Piece = { role: 'pawn', color: 'white' };
const king: Piece = { role: 'king', color: 'white' };
const blackKnight: Piece = { role: 'knight', color: 'black' };

describe('premove labels', () => {
	it('never shows a pawn going straight as a capture', () => {
		const before: Pieces = new Map([['e5', blackKnight]]);
		expect(premoveLabel('e4', 'e5', pawn, before)).toBe('e5');
	});

	it('shows a diagonal pawn move as a capture', () => {
		expect(premoveLabel('e4', 'd5', pawn, new Map())).toBe('exd5');
	});

	it('reads a king move of two files as castling', () => {
		expect(premoveLabel('e1', 'g1', king, new Map())).toBe('O-O');
		expect(premoveLabel('e1', 'c1', king, new Map())).toBe('O-O-O');
	});

	it('writes the promotion letter in UCI', () => {
		expect(uciOf('e7', 'e8', 'knight')).toBe('e7e8n');
		expect(uciOf('e7', 'e8', 'queen')).toBe('e7e8q');
	});
});
