"""Builds the weekly ladders: one climb per week, every puzzle at least as long and higher rated than the one before.

Usage:
    python tools/build_ladder.py CSV [CSV ...] OUTPUT_FOLDER [--lengths 2,2,3,3,3,4,4,4,4,5] [--start 2200]
                                 [--step 50] [--top-min 2700] [--weeks 52] [--first 2026-11-23] [--seed 2026]
                                 [--tries 300]

    python tools/build_ladder.py ../PremovedTactics-data/rezultate/nucleu_premove_A2plus_si_B.csv ../PremovedTactics-data/rezultate/nivel_C_verificat.csv public/ladder-data

Rules:
    - puzzle i has exactly lengths[i] moves for the solver; the last value means "at least";
    - puzzle 1 is rated above --start, each next one at least --step above the one before, and the last
      one above --top-min as well;
    - a puzzle is used once in the whole year, a source game once per week, and the ladders' puzzles are
      listed in ids.txt so build_puzzle_data.py can leave them out of the normal puzzle pool (--exclude).

Each climb is built from its last puzzle down: the last puzzles are the scarce ones, so they are spread
over their pool first, and each puzzle below is drawn between its own floor and the one above minus
--step. The draw is repeated with --tries seeds and the one that fills most weeks is kept. Weeks the
rules cannot fill are reported, not filled with weaker puzzles. The weeks are then
shuffled, so difficulty does not grow week by week.

Output:
    index.json     {"version", "first", "lengths", "weeks": [{"week", "from"}]}
    weeks/N.json   {"week", "from", "puzzles": [record, ...]}, one file per week, with records as in
                   build_puzzle_data.py plus the rating deviation. A week is read on its own: to climb it,
                   and to try one of its puzzles again later (from History, or from the ladder page).
    ids.txt        one puzzle id per line
"""

import bisect
import csv
import datetime
import json
import os
import random
import sys

DEFAULTS = {
	'--lengths': '2,2,3,3,3,4,4,4,4,5',
	'--start': '2200',
	'--step': '50',
	'--top-min': '2700',
	'--weeks': '52',
	'--first': '2026-11-23',
	'--seed': '2026',
	'--tries': '300',
}


def parse_args(argv):
	options = dict(DEFAULTS)
	positional = []
	i = 0
	while i < len(argv):
		if argv[i] in options:
			options[argv[i]] = argv[i + 1]
			i += 2
		else:
			positional.append(argv[i])
			i += 1
	if len(positional) < 2:
		print(__doc__)
		sys.exit(1)
	return positional[:-1], positional[-1], options


def record(row):
	return [
		row['PuzzleId'],
		row['FEN'],
		row['Moves'],
		int(row['Rating']),
		1 if int(row['Popularity']) >= 80 and int(row['NbPlays']) >= 1000 else 0,
		row['Themes'],
		row['GameUrl'].replace('https://lichess.org/', ''),
		row['OpeningTags'],
		row['Tier'],
		int(row['RatingDeviation']),
	]


def game_of(pick):
	return pick[2][6].split('#')[0]


def build(pools, lengths, start, step, top_min, weeks, rng):
	n = len(lengths)
	top_floor = max(start + step * (n - 1), top_min)
	top_pool = [p for p in pools[lengths[-1]] if p[0] > top_floor]
	if len(top_pool) > weeks:
		stride = len(top_pool) / weeks
		order = [top_pool[int(i * stride)] for i in range(weeks)]
		order += [p for p in top_pool if p not in order]
	else:
		order = list(top_pool)

	ladders = []
	for top in order:
		if top not in pools[lengths[-1]]:
			continue
		picks = [top]
		ceiling = top[0]
		ok = True
		for level in range(n - 2, -1, -1):
			pool = pools[lengths[level]]
			floor = start + step * level
			lo = bisect.bisect_right(pool, (floor, '￿'))
			hi = bisect.bisect_left(pool, (ceiling - step + 1,))
			games = {game_of(q) for q in picks}
			if lo >= hi:
				ok = False
				break
			# A rating drawn towards the lower part of the window, so the puzzles below keep room, then the
			# first puzzle at or above it (from another game).
			target = pool[lo][0] + (pool[hi - 1][0] - pool[lo][0]) * rng.random() ** 2
			first = bisect.bisect_left(pool, (target,), lo, hi)
			choice = None
			for index in list(range(first, hi)) + list(range(lo, first)):
				if game_of(pool[index]) not in games:
					choice = pool[index]
					break
			if choice is None:
				ok = False
				break
			picks.append(choice)
			ceiling = choice[0]
		if not ok:
			continue
		picks.reverse()
		for level, pick in enumerate(picks):
			pools[lengths[level]].remove(pick)
		ladders.append([pick[2] for pick in picks])
		if len(ladders) == weeks:
			break
	return ladders


def main():
	sources, out, options = parse_args(sys.argv[1:])
	lengths = [int(x) for x in options['--lengths'].split(',')]
	start = int(options['--start'])
	step = int(options['--step'])
	top_min = int(options['--top-min'])
	weeks = int(options['--weeks'])
	first = datetime.date.fromisoformat(options['--first'])
	if first.weekday() != 0:
		sys.exit('--first must be a Monday')
	if any(b < a for a, b in zip(lengths, lengths[1:])):
		sys.exit('--lengths must not get shorter')

	longest = lengths[-1]
	pools = {length: [] for length in set(lengths)}
	seen = set()
	for src in sources:
		with open(src, newline='', encoding='utf-8') as f:
			for row in csv.DictReader(f):
				if row['PuzzleId'] in seen:
					continue
				seen.add(row['PuzzleId'])
				moves = int(row['UserMoves'])
				key = longest if moves >= longest else moves
				if key in pools:
					pools[key].append((int(row['Rating']), row['PuzzleId'], record(row)))
	for key in pools:
		# Nothing below the first puzzle's floor can be used.
		pools[key] = sorted(p for p in pools[key] if p[0] > start)

	seed = int(options['--seed'])
	ladders = []
	for attempt in range(int(options['--tries'])):
		trial = build({k: list(v) for k, v in pools.items()}, lengths, start, step, top_min, weeks, random.Random(seed + attempt))
		if len(trial) > len(ladders):
			ladders = trial
		if len(ladders) == weeks:
			break
	random.Random(int(options['--seed'])).shuffle(ladders)

	weeks_dir = os.path.join(out, 'weeks')
	os.makedirs(weeks_dir, exist_ok=True)
	index = {'version': 3, 'first': first.isoformat(), 'lengths': lengths, 'weeks': []}
	for n, ladder in enumerate(ladders):
		week = {'week': n + 1, 'from': (first + datetime.timedelta(weeks=n)).isoformat()}
		index['weeks'].append(week)
		with open(os.path.join(weeks_dir, f'{n + 1}.json'), 'w', encoding='utf-8') as f:
			json.dump({**week, 'puzzles': ladder}, f, separators=(',', ':'))
	with open(os.path.join(out, 'index.json'), 'w', encoding='utf-8') as f:
		json.dump(index, f, separators=(',', ':'))
	with open(os.path.join(out, 'ids.txt'), 'w', encoding='utf-8') as f:
		for ladder in ladders:
			for puzzle in ladder:
				f.write(puzzle[0] + '\n')

	print(f'{len(ladders)} weekly ladders of {len(lengths)} puzzles ({options["--lengths"]} moves, the last one or more), '
		  f'from above {start}, +{step} or more each, the last above {top_min}')
	if len(ladders) < weeks:
		print(f'only {len(ladders)} of the {weeks} weeks asked for: not enough puzzles for these rules')
	for i, length in enumerate(lengths):
		column = sorted(ladder[i][3] for ladder in ladders)
		if column:
			print(f'  puzzle {i + 1} ({length}{"+" if i == len(lengths) - 1 else ""} moves): '
				  f'{column[0]}-{column[-1]}, median {column[len(column) // 2]}')


if __name__ == '__main__':
	main()
