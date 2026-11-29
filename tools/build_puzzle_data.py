"""Builds the static puzzle files PremovedTactics loads from a filtered puzzle CSV.

Usage:
    python tools/build_puzzle_data.py CSV [CSV ...] OUTPUT_FOLDER [--exclude public/ladder-data/ids.txt]
    python tools/build_puzzle_data.py ../PremovedTactics-data/rezultate/nucleu_premove_A2plus_si_B.csv public/puzzle-data
    python tools/build_puzzle_data.py ../PremovedTactics-data/rezultate/nucleu_premove_A2plus_si_B.csv ../PremovedTactics-data/rezultate/nivel_C_verificat.csv public/puzzle-data

Input: CSVs written by premove_stats.py or verify_c.py (Lichess columns plus Tier and UserMoves).
A puzzle found in more than one file is kept once. Puzzles listed in the --exclude file (the weekly
ladders' puzzles) are left out, so they never turn up in Rated or Practice first.
Output, under the output folder:
    index.json                 counts per length and rating band, lowest and highest rating
    <len>/<band>/<n>.json      chunks of puzzles, shuffled, at most CHUNK puzzles each

<len> is the number of the solver's moves (2, 3, 4, or 5 for five and more);
<band> is the puzzle rating divided by 100.
Each puzzle is a JSON array:
    [id, fen, moves, rating, popular, themes, game, opening, tier, rating_deviation]
"""

import csv
import json
import os
import random
import shutil
import sys
import tempfile

CHUNK = 5000
SEED = 20261125


def length_bucket(user_moves: int) -> int:
	return min(user_moves, 5)


def main(sources: list[str], out: str, exclude: set[str]) -> None:
	if os.path.isdir(out):
		shutil.rmtree(out)
	os.makedirs(out)
	tmp = tempfile.mkdtemp(prefix='puzzles-')
	handles: dict[tuple[int, int], object] = {}
	counts: dict[tuple[int, int], int] = {}
	total = 0
	low = None
	high = None
	seen: set[str] = set(exclude)
	for src in sources:
		with open(src, newline='', encoding='utf-8') as f:
			for row in csv.DictReader(f):
				user_moves = int(row['UserMoves'])
				if user_moves < 2 or row['PuzzleId'] in seen:
					continue
				seen.add(row['PuzzleId'])
				rating = int(row['Rating'])
				key = (length_bucket(user_moves), max(0, rating // 100))
				popular = 1 if int(row['Popularity']) >= 80 and int(row['NbPlays']) >= 1000 else 0
				game = row['GameUrl'].replace('https://lichess.org/', '')
				record = [
					row['PuzzleId'],
					row['FEN'],
					row['Moves'],
					rating,
					popular,
					row['Themes'],
					game,
					row['OpeningTags'],
					row['Tier'],
					int(row['RatingDeviation']),
				]
				h = handles.get(key)
				if h is None:
					if len(handles) > 200:
						for open_handle in handles.values():
							open_handle.close()
						handles.clear()
					h = open(os.path.join(tmp, f'{key[0]}_{key[1]}.jsonl'), 'a', encoding='utf-8')
					handles[key] = h
				h.write(json.dumps(record, separators=(',', ':'), ensure_ascii=False) + '\n')
				counts[key] = counts.get(key, 0) + 1
				total += 1
				low = rating if low is None else min(low, rating)
				high = rating if high is None else max(high, rating)
	for h in handles.values():
		h.close()

	rng = random.Random(SEED)
	buckets: dict[str, dict[str, dict[str, int]]] = {}
	for (length, band), count in sorted(counts.items()):
		with open(os.path.join(tmp, f'{length}_{band}.jsonl'), encoding='utf-8') as f:
			lines = f.read().splitlines()
		rng.shuffle(lines)
		folder = os.path.join(out, str(length), str(band))
		os.makedirs(folder, exist_ok=True)
		chunks = 0
		for start in range(0, len(lines), CHUNK):
			with open(os.path.join(folder, f'{chunks}.json'), 'w', encoding='utf-8') as f:
				f.write('[' + ','.join(lines[start:start + CHUNK]) + ']')
			chunks += 1
		buckets.setdefault(str(length), {})[str(band)] = {'count': count, 'chunks': chunks}
	shutil.rmtree(tmp)

	index = {
		'version': 1,
		'total': total,
		'minRating': low,
		'maxRating': high,
		'chunkSize': CHUNK,
		'sources': [os.path.basename(src) for src in sources],
		'buckets': buckets,
	}
	with open(os.path.join(out, 'index.json'), 'w', encoding='utf-8') as f:
		json.dump(index, f, separators=(',', ':'))
	print(f'{total} puzzles in {sum(b["chunks"] for l in buckets.values() for b in l.values())} files')


if __name__ == '__main__':
	args = sys.argv[1:]
	excluded: set[str] = set()
	if '--exclude' in args:
		at = args.index('--exclude')
		with open(args[at + 1], encoding='utf-8') as f:
			excluded = {line.strip() for line in f if line.strip()}
		del args[at:at + 2]
	if len(args) < 2:
		print(__doc__)
		sys.exit(1)
	main(args[:-1], args[-1], excluded)
