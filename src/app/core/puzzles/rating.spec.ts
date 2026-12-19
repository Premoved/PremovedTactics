import { INITIAL_RATING, isProvisional, ratePuzzle } from './rating';

// The backend's Glicko2Test checks the same numbers: the two must stay in step.
describe('ratePuzzle', () => {
	it('rates a first win as the backend does', () => {
		const after = ratePuzzle(INITIAL_RATING, 1800, true, 75);
		expect(after.rating).toBe(2079);
		expect(after.deviation).toBeCloseTo(350.31314539438415, 9);
		expect(after.volatility).toBeCloseTo(0.09001028000350254, 12);
		expect(after.games).toBe(1);
	});

	it('rates a loss after it as the backend does', () => {
		const first = ratePuzzle(INITIAL_RATING, 1800, true, 75);
		const after = ratePuzzle(first, 1400, false);
		expect(after.rating).toBe(1459);
		expect(after.deviation).toBeCloseTo(336.9828771923444, 9);
		expect(after.volatility).toBeCloseTo(0.09008708571992187, 12);
		expect(after.games).toBe(2);
	});

	it('keeps a new rating provisional', () => {
		expect(isProvisional(INITIAL_RATING)).toBe(true);
	});
});
