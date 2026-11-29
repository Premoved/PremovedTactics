#!/usr/bin/env python3
"""
PremovedTactics - verificarea nivelului C cu motorul.

Nivelul C: aceeași secvență de mutări ale tale e legală împotriva oricărei apărări,
dar până acum doar materialul de la final arăta că linia ține. Aici fiecare poziție
finală din arborele de apărări (după ultima ta mutare) e evaluată cu un motor UCI
(Stockfish). Puzzle-ul trece dacă la ORICE apărare rămâi câștigător cel puțin cât
în linia principală (minus o marjă), adică premove-ul e la fel de sigur.

Criteriul pentru fiecare poziție finală (scor din partea ta, în centipioni, mat = ±100000):
    - scorul >= PRAG_ABSOLUT (câștig clar; pentru puzzle-urile de egalare: >= -50);
    - și scorul >= scorul liniei principale - MARJA, sau scorul >= CASTIG_SIGUR.
Mat în linia ta la orice apărare trece mereu; pat sau final de partidă mai devreme nu.

Folosire:
    python verify_c.py count  nivel_C_candidati_euristic.csv
        -> doar numără pozițiile de evaluat (fără motor), ca să știi cât durează
    python verify_c.py run    nivel_C_candidati_euristic.csv verificare_C.csv STOCKFISH [--workers N] [--nodes N]
        -> evaluează; se poate opri oricând (Ctrl+C) și relua cu aceeași comandă
    python verify_c.py merge  nivel_C_candidati_euristic.csv verificare_C.csv nivel_C_verificat.csv
        -> scrie puzzle-urile C care au trecut, în același format ca celelalte niveluri

Pe Windows, STOCKFISH poate fi stockfish.exe din PremovedPrep-App\\resources\\engines.
"""
import csv
import os
import subprocess
import sys
import time
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from premove_filter import Pos, parse_uci  # noqa: E402

PRAG_ABSOLUT = 150
PRAG_EGALARE = -50
MARJA = 150
CASTIG_SIGUR = 500
MATE = 100000
NODES_DEFAULT = 60000
LEAF_CAP = 400          # puzzle-uri cu mai multe poziții finale sunt sărite (rare)

FILES = 'abcdefgh'


def fen_of(pos):
    rows = []
    for r in range(7, -1, -1):
        row = ''
        empty = 0
        for f in range(8):
            p = pos.b[r * 16 + f]
            if p is None:
                empty += 1
            else:
                if empty:
                    row += str(empty)
                    empty = 0
                row += p
        if empty:
            row += str(empty)
        rows.append(row)
    castle = ''.join(c for c in 'KQkq' if c in pos.castle) or '-'
    ep = '-' if pos.ep < 0 else FILES[pos.ep & 7] + str((pos.ep >> 4) + 1)
    return f"{'/'.join(rows)} {'w' if pos.white else 'b'} {castle} {ep} 0 1"


def leaves(fen, moves):
    """(main_leaf, {leaf_fen: kind}) with kind 'pos' (to evaluate), 'mate' or 'over'."""
    pos = Pos(fen)
    ms = [parse_uci(x) for x in moves.split()]
    pos.make(ms[0])
    sol = ms[1:]
    user_seq = sol[0::2]

    undo = [pos.make(m) for m in sol]
    main = fen_of(pos)
    main_kind = terminal(pos)
    for u in reversed(undo):
        pos.unmake(u)

    found = {}

    def rec(k):
        if len(found) > LEAF_CAP:
            raise OverflowError
        m = user_seq[k]
        if not pos.is_legal(m):
            found['illegal'] = 'over'
            return
        u = pos.make(m)
        try:
            if k == len(user_seq) - 1:
                found[fen_of(pos)] = terminal(pos)
                return
            replies = pos.legal()
            if not replies:
                found[fen_of(pos)] = 'mate' if pos.in_check() else 'over'
                return
            for r in replies:
                ur = pos.make(r)
                rec(k + 1)
                pos.unmake(ur)
        finally:
            pos.unmake(u)

    rec(0)
    return (main, main_kind), found


def terminal(pos):
    if pos.legal(limit=1):
        return 'pos'
    return 'mate' if pos.in_check() else 'over'


# ---------------------------------------------------------------- engine

class Engine:
    def __init__(self, path, nodes):
        self.nodes = nodes
        self.p = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.send('uci')
        self.wait('uciok')
        self.send('setoption name Threads value 1')
        self.send('setoption name Hash value 32')
        self.send('isready')
        self.wait('readyok')

    def send(self, line):
        self.p.stdin.write(line + '\n')
        self.p.stdin.flush()

    def wait(self, token):
        while True:
            line = self.p.stdout.readline()
            if not line:
                raise RuntimeError('engine stopped')
            if line.startswith(token):
                return line

    def score(self, fen):
        """Score for the side to move, in centipawns (mate = ±MATE)."""
        self.send('position fen ' + fen)
        self.send(f'go nodes {self.nodes}')
        last = None
        while True:
            line = self.p.stdout.readline()
            if not line:
                raise RuntimeError('engine stopped')
            if line.startswith('info') and ' score ' in line:
                last = line
            elif line.startswith('bestmove'):
                break
        if last is None:
            return 0
        parts = last.split()
        i = parts.index('score')
        kind, value = parts[i + 1], int(parts[i + 2])
        if kind == 'mate':
            return MATE - abs(value) if value > 0 else -(MATE - abs(value))
        return value

    def close(self):
        try:
            self.send('quit')
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


def user_score(engine, fen, kind):
    if kind == 'mate':
        return MATE
    if kind == 'over':
        return None
    return -engine.score(fen)          # the opponent is to move at every leaf


_engine = None


def _init(path, nodes):
    global _engine
    _engine = Engine(path, nodes)


def _check(row):
    pid, fen, moves, themes = row
    try:
        (main, main_kind), found = leaves(fen, moves)
    except OverflowError:
        return pid, 'skip', 0, '', ''
    if 'illegal' in found:
        return pid, 'no', len(found), '', 'illegal'
    main_score = user_score(_engine, main, main_kind)
    if main_score is None:
        return pid, 'no', len(found), '', 'main over'
    floor = PRAG_EGALARE if 'equality' in themes.split() else PRAG_ABSOLUT
    if main_score < floor:
        return pid, 'no', len(found), main_score, 'main weak'
    worst = MATE
    for leaf, kind in found.items():
        s = main_score if leaf == main else user_score(_engine, leaf, kind)
        if s is None:
            return pid, 'no', len(found), main_score, 'over'
        worst = min(worst, s)
        if s < floor or (s < main_score - MARJA and s < CASTIG_SIGUR):
            return pid, 'no', len(found), main_score, s
    return pid, 'yes', len(found), main_score, worst


# ---------------------------------------------------------------- commands

def read_rows(src):
    with open(src, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            yield row['PuzzleId'], row['FEN'], row['Moves'], row['Themes']


def cmd_count(src):
    total = 0
    puzzles = 0
    over = 0
    hist = {}
    t = time.time()
    for pid, fen, moves, themes in read_rows(src):
        try:
            _, found = leaves(fen, moves)
            n = len(found)
        except OverflowError:
            over += 1
            continue
        puzzles += 1
        total += n
        b = n if n < 10 else (10 if n < 20 else (20 if n < 50 else 50))
        hist[b] = hist.get(b, 0) + 1
    print(f'{puzzles} puzzles, {total} positions to evaluate, {over} over {LEAF_CAP}, {time.time() - t:.0f}s')
    for k in sorted(hist):
        print(f'  {k}{"+" if k >= 10 else ""}: {hist[k]}')


def cmd_run(src, dst, engine, workers, nodes):
    done = set()
    if os.path.exists(dst):
        with open(dst, newline='', encoding='utf-8') as f:
            for row in csv.reader(f):
                if row and row[0] != 'PuzzleId':
                    done.add(row[0])
    rows = [r for r in read_rows(src) if r[0] not in done]
    print(f'{len(done)} already checked, {len(rows)} to go, {workers} engines, {nodes} nodes per position')
    new = not os.path.exists(dst)
    out = open(dst, 'a', newline='', encoding='utf-8')
    w = csv.writer(out)
    if new:
        w.writerow(['PuzzleId', 'Result', 'Positions', 'MainScore', 'Worst'])
    t = time.time()
    n = 0
    passed = 0
    with Pool(workers, initializer=_init, initargs=(engine, nodes)) as pool:
        try:
            for res in pool.imap_unordered(_check, rows, chunksize=16):
                w.writerow(res)
                n += 1
                passed += res[1] == 'yes'
                if n % 500 == 0:
                    out.flush()
                    rate = n / (time.time() - t)
                    left = (len(rows) - n) / rate / 3600
                    print(f'{n}/{len(rows)}  passed {passed}  {rate:.1f}/s  ~{left:.1f} h left', flush=True)
        except KeyboardInterrupt:
            print('stopped; run the same command again to continue')
            pool.terminate()
    out.close()


def cmd_merge(src, checked, dst):
    ok = set()
    with open(checked, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            if row['Result'] == 'yes':
                ok.add(row['PuzzleId'])
    kept = 0
    with open(src, newline='', encoding='utf-8') as fi, open(dst, 'w', newline='', encoding='utf-8') as fo:
        reader = csv.DictReader(fi)
        writer = csv.DictWriter(fo, fieldnames=reader.fieldnames)
        writer.writeheader()
        for row in reader:
            if row['PuzzleId'] in ok:
                writer.writerow(row)
                kept += 1
    print(f'{kept} puzzles passed, written to {dst}')
    by_len = {}
    by_band = {}
    with open(dst, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            n = min(int(row['UserMoves']), 5)
            by_len[n] = by_len.get(n, 0) + 1
            r = int(row['Rating'])
            band = '<1000' if r < 1000 else '1000-1399' if r < 1400 else '1400-1799' if r < 1800 else '1800-2199' if r < 2200 else '2200-2599' if r < 2600 else '>=2600'
            by_band[band] = by_band.get(band, 0) + 1
    print('by your moves:', ', '.join(f'{k if k < 5 else "5+"}: {v}' for k, v in sorted(by_len.items())))
    print('by rating:', ', '.join(f'{k}: {by_band.get(k, 0)}' for k in ['<1000', '1000-1399', '1400-1799', '1800-2199', '2200-2599', '>=2600']))


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a:
        print(__doc__)
        sys.exit(1)
    if a[0] == 'count' and len(a) == 2:
        cmd_count(a[1])
    elif a[0] == 'run' and len(a) >= 4:
        opts = dict(zip(a[4::2], a[5::2]))
        cmd_run(a[1], a[2], a[3], int(opts.get('--workers', max(1, (os.cpu_count() or 2) - 1))),
                int(opts.get('--nodes', NODES_DEFAULT)))
    elif a[0] == 'merge' and len(a) == 4:
        cmd_merge(a[1], a[2], a[3])
    else:
        print(__doc__)
        sys.exit(1)
