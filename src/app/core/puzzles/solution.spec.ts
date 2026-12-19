import { Key } from '@lichess-org/chessground/types';
import { Puzzle } from './puzzle.model';
import { EnteredMove, judge, prepare } from './solution';

// Black's setup move, then a back-rank mate in one.
const puzzle = {
	id: 'test',
	fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1',
	moves: ['g8h8', 'd1d8'],
	rating: 1000,
	popular: true,
	themes: [],
	game: '',
	opening: '',
	tier: 'A',
	deviation: 80,
	ref: { length: 1, band: 0, chunk: 0 },
} as Puzzle;

const entered = (uci: string): EnteredMove => ({
	orig: uci.slice(0, 2) as Key,
	dest: uci.slice(2, 4) as Key,
	uci,
	label: uci,
});

describe('judge', () => {
	const prepared = prepare(puzzle);

	it('accepts the solution', () => {
		const verdict = judge(puzzle, prepared, [entered('d1d8')]);
		expect(verdict.solved).toBe(true);
		expect(verdict.playedSan).toEqual(['Rd8#']);
	});

	it('marks a wrong move where it was entered', () => {
		const verdict = judge(puzzle, prepared, [entered('d1d7')]);
		expect(verdict.solved).toBe(false);
		expect(verdict.failedAt).toBe(0);
		expect(verdict.wrong?.uci).toBe('d1d7');
	});

	it('counts a missing move as failed', () => {
		const verdict = judge(puzzle, prepared, []);
		expect(verdict.solved).toBe(false);
		expect(verdict.failedAt).toBe(0);
	});
});
