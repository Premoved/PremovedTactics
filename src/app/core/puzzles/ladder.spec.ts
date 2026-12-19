import { LadderResult, LadderWeek, maxPointsOf, pointsOf } from './ladder';

// The backend's LadderRulesTest checks the same points: the two must stay in step.
const week = { lengths: [2, 2, 3, 3, 3, 4, 4, 4, 4, 5] } as unknown as LadderWeek;
const results = (letters: string): LadderResult[] => [...letters].map((l) => (l === 'S' ? 'solved' : 'failed'));

describe('ladder points', () => {
	it('gives forty for every point', () => {
		expect(maxPointsOf(week)).toBe(40);
		expect(pointsOf(week, results('SSSSSSSSSS'))).toBe(40);
	});

	it('adds two for a level solved in full', () => {
		expect(pointsOf(week, results('SSSSF'))).toBe(12);
	});

	it('gives the last puzzle no bonus of its own', () => {
		expect(pointsOf(week, results('FFFFFFFFFS'))).toBe(5);
	});

	it('gives nothing for nothing solved', () => {
		expect(pointsOf(week, results(''))).toBe(0);
		expect(pointsOf(week, results('FFFFFFFFFF'))).toBe(0);
	});
});
