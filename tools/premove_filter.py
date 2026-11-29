#!/usr/bin/env python3
"""
PremovedTactics - filtrarea puzzle-urilor Lichess pentru premove-uri sigure.

Fără biblioteci externe (generator de mutări legale propriu, 0x88).

Format Lichess: Moves[0] e mutarea adversarului care duce la poziția puzzle-ului;
apoi alternează: utilizator (indici impari), adversar (indici pari). Soluția se
termină mereu cu o mutare a utilizatorului.

Niveluri:
  A  - complet forțat: la fiecare rând al adversarului există o singură mutare legală.
  B  - premove sigur, verificat: aceeași secvență de mutări ale utilizatorului e legală
       împotriva ORICĂREI apărări și se termină cu mat (doar puzzle-uri de mat).
  C  - premove legal (euristic): secvența rămâne legală împotriva oricărei apărări și
       la final materialul nu e mai prost decât în linia principală. Nu e verificat cu
       motorul - candidat, nu garanție.
  -  - nu se califică (sau arborele de apărări e prea mare: 'X').

Folosire (Python 3, fără pachete externe):
  python premove_filter.py test                      # verificare generator de mutări (perft)
  python tools/premove_filter.py all ../PremovedTactics-data/lichess_db_puzzle.csv ../PremovedTactics-data/rezultate
      -> rulează pe toate nucleele, apoi scrie în 'rezultate' fișierele pe niveluri
         și statistica.json (are nevoie de premove_stats.py în același folder)
  Datele (dump-ul Lichess și rezultatele) stau în afara repo-ului, în ../PremovedTactics-data.
"""
import sys, csv, os, json

# ---------------------------------------------------------------- board (0x88)
N, S, E, W = 16, -16, 1, -1
KNIGHT = (33, 31, 18, 14, -33, -31, -18, -14)
KING = (16, -16, 1, -1, 17, 15, -17, -15)
BISHOP = (17, 15, -17, -15)
ROOK = (16, -16, 1, -1)
VAL = {'P': 1, 'N': 3, 'B': 3, 'R': 5, 'Q': 9, 'K': 0}

def sq_of(name):  # 'e4' -> 0x88 index
    return (ord(name[1]) - 49) * 16 + (ord(name[0]) - 97)

class Pos:
    __slots__ = ('b', 'white', 'castle', 'ep', 'kw', 'kb')
    def __init__(self, fen):
        parts = fen.split()
        self.b = [None] * 128
        r = 7
        f = 0
        for ch in parts[0]:
            if ch == '/':
                r -= 1; f = 0
            elif ch.isdigit():
                f += int(ch)
            else:
                s = r * 16 + f
                self.b[s] = ch
                if ch == 'K': self.kw = s
                elif ch == 'k': self.kb = s
                f += 1
        self.white = parts[1] == 'w'
        self.castle = set(parts[2]) - {'-'}
        self.ep = sq_of(parts[3]) if parts[3] != '-' else -1

    # is square s attacked by side (white=True)?
    def attacked(self, s, white):
        b = self.b
        if white:
            for d in (-15, -17):
                t = s + d
                if not t & 0x88 and b[t] == 'P': return True
            n, bq, rq, k = 'N', ('B', 'Q'), ('R', 'Q'), 'K'
        else:
            for d in (15, 17):
                t = s + d
                if not t & 0x88 and b[t] == 'p': return True
            n, bq, rq, k = 'n', ('b', 'q'), ('r', 'q'), 'k'
        for d in KNIGHT:
            t = s + d
            if not t & 0x88 and b[t] == n: return True
        for d in KING:
            t = s + d
            if not t & 0x88 and b[t] == k: return True
        for d in BISHOP:
            t = s + d
            while not t & 0x88:
                p = b[t]
                if p is not None:
                    if p in bq: return True
                    break
                t += d
        for d in ROOK:
            t = s + d
            while not t & 0x88:
                p = b[t]
                if p is not None:
                    if p in rq: return True
                    break
                t += d
        return False

    def pseudo(self):
        b = self.b
        own = str.isupper if self.white else str.islower
        for s in range(128):
            if s & 0x88: continue
            p = b[s]
            if p is None or not own(p): continue
            yield from self.gen_from(s, p)

    def gen_from(self, s, p):
        b = self.b
        white = self.white
        own = str.isupper if white else str.islower
        u = p.upper()
        if u == 'P':
            fwd = 16 if white else -16
            start = 1 if white else 6
            last = 7 if white else 0
            t = s + fwd
            if not t & 0x88 and b[t] is None:
                if t >> 4 == last:
                    for pr in 'qrbn': yield (s, t, pr)
                else:
                    yield (s, t, None)
                    if s >> 4 == start and b[t + fwd] is None:
                        yield (s, t + fwd, None)
            for d in ((15, 17) if white else (-15, -17)):
                t = s + d
                if t & 0x88: continue
                q = b[t]
                if (q is not None and not own(q)) or t == self.ep:
                    if t >> 4 == last:
                        for pr in 'qrbn': yield (s, t, pr)
                    else:
                        yield (s, t, None)
        elif u == 'N' or u == 'K':
            for d in (KNIGHT if u == 'N' else KING):
                t = s + d
                if t & 0x88: continue
                q = b[t]
                if q is None or not own(q): yield (s, t, None)
            if u == 'K':
                yield from self.castles(s)
        else:
            dirs = BISHOP if u == 'B' else ROOK if u == 'R' else KING
            for d in dirs:
                t = s + d
                while not t & 0x88:
                    q = b[t]
                    if q is None:
                        yield (s, t, None)
                    else:
                        if not own(q): yield (s, t, None)
                        break
                    t += d

    def is_legal(self, m):
        p = self.b[m[0]]
        if p is None or p.isupper() != self.white: return False
        if m not in list(self.gen_from(m[0], p)): return False
        u = self.make(m)
        k = self.kb if self.white else self.kw
        ok = not self.attacked(k, self.white)
        self.unmake(u)
        return ok

    def castles(self, s):
        b = self.b
        if self.white:
            if s != 4: return
            if 'K' in self.castle and b[7] == 'R' and b[5] is None and b[6] is None \
               and not self.attacked(4, False) and not self.attacked(5, False) and not self.attacked(6, False):
                yield (4, 6, None)
            if 'Q' in self.castle and b[0] == 'R' and b[1] is None and b[2] is None and b[3] is None \
               and not self.attacked(4, False) and not self.attacked(3, False) and not self.attacked(2, False):
                yield (4, 2, None)
        else:
            if s != 116: return
            if 'k' in self.castle and b[119] == 'r' and b[117] is None and b[118] is None \
               and not self.attacked(116, True) and not self.attacked(117, True) and not self.attacked(118, True):
                yield (116, 118, None)
            if 'q' in self.castle and b[112] == 'r' and b[113] is None and b[114] is None and b[115] is None \
               and not self.attacked(116, True) and not self.attacked(115, True) and not self.attacked(114, True):
                yield (116, 114, None)

    def make(self, m):
        s, t, pr = m
        b = self.b
        p = b[s]
        cap = b[t]
        undo = (s, t, p, cap, set(self.castle), self.ep, self.kw, self.kb, None)
        b[t] = (pr.upper() if self.white else pr) if pr else p
        b[s] = None
        u = p.upper()
        epcap = None
        if u == 'P' and t == self.ep:
            c = t - 16 if self.white else t + 16
            epcap = (c, b[c]); b[c] = None
        if u == 'K':
            if self.white: self.kw = t
            else: self.kb = t
            if t - s == 2: b[t - 1] = b[t + 1]; b[t + 1] = None
            elif s - t == 2: b[t + 1] = b[t - 2]; b[t - 2] = None
        self.ep = (s + t) // 2 if u == 'P' and abs(t - s) == 32 else -1
        if self.castle:
            for x in (s, t):
                if x == 4: self.castle -= {'K', 'Q'}
                elif x == 116: self.castle -= {'k', 'q'}
                elif x == 7: self.castle.discard('K')
                elif x == 0: self.castle.discard('Q')
                elif x == 119: self.castle.discard('k')
                elif x == 112: self.castle.discard('q')
        self.white = not self.white
        return undo[:8] + (epcap,)

    def unmake(self, undo):
        s, t, p, cap, castle, ep, kw, kb, epcap = undo
        b = self.b
        self.white = not self.white
        b[s] = p; b[t] = cap
        if epcap: b[epcap[0]] = epcap[1]
        if p.upper() == 'K':
            if t - s == 2: b[t + 1] = b[t - 1]; b[t - 1] = None
            elif s - t == 2: b[t - 2] = b[t + 1]; b[t + 1] = None
        self.castle = castle; self.ep = ep; self.kw = kw; self.kb = kb

    def pinned(self, k, white):
        b = self.b
        own = str.isupper if white else str.islower
        out = set()
        for d in KING:
            diag = d in BISHOP
            t = k + d
            first = None
            while not t & 0x88:
                p = b[t]
                if p is not None:
                    if first is None:
                        if own(p): first = t
                        else: break
                    else:
                        if not own(p):
                            u = p.upper()
                            if u == 'Q' or (diag and u == 'B') or (not diag and u == 'R'):
                                out.add(first)
                        break
                t += d
        return out

    def _slow_ok(self, m):
        u = self.make(m)
        k = self.kb if self.white else self.kw
        ok = not self.attacked(k, self.white)
        self.unmake(u)
        return ok

    def legal(self, limit=None):
        white = self.white
        k = self.kw if white else self.kb
        out = []
        if self.attacked(k, not white):
            for m in self.pseudo():
                if self._slow_ok(m):
                    out.append(m)
                    if limit and len(out) >= limit: break
            return out
        pins = self.pinned(k, white)
        b = self.b
        ep = self.ep
        for m in self.pseudo():
            s, t, _ = m
            p = b[s]
            if s == k:
                if abs(t - s) == 2:
                    ok = True          # castling squares already checked in castles()
                else:
                    cap = b[t]; b[s] = None; b[t] = p
                    ok = not self.attacked(t, not white)
                    b[s] = p; b[t] = cap
            elif s in pins or (t == ep and p in 'Pp'):
                ok = self._slow_ok(m)
            else:
                ok = True
            if ok:
                out.append(m)
                if limit and len(out) >= limit: break
        return out

    def in_check(self):
        return self.attacked(self.kw if self.white else self.kb, not self.white)

    def material(self, white):  # material balance from 'white' side's view
        tot = 0
        for p in self.b:
            if p is None: continue
            v = VAL[p.upper()]
            tot += v if p.isupper() == white else -v
        return tot

def parse_uci(u):
    return (sq_of(u[0:2]), sq_of(u[2:4]), u[4] if len(u) > 4 else None)

# ---------------------------------------------------------------- perft (self-test)
def perft(pos, d):
    if d == 0: return 1
    n = 0
    for m in pos.legal():
        u = pos.make(m); n += perft(pos, d - 1); pos.unmake(u)
    return n

def selftest():
    tests = [
        ('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 3, 8902),
        ('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862),
        ('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238),
        ('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467),
        ('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379),
    ]
    for fen, d, exp in tests:
        got = perft(Pos(fen), d)
        print(('OK ' if got == exp else 'FAIL'), d, got, exp, fen)
        if got != exp: sys.exit(1)

# ---------------------------------------------------------------- analysis
NODE_CAP = 1500

def analyse(fen, moves, is_mate):
    """returns (tier, user_moves, opp_points, max_opp_choices)"""
    pos = Pos(fen)
    ms = [parse_uci(x) for x in moves]
    pos.make(ms[0])                     # opponent's setup move
    user_white = pos.white
    sol = ms[1:]
    user_moves = (len(sol) + 1) // 2
    # Tier A along the main line
    forced = True
    opp_points = 0
    max_choices = 1
    undo = []
    for i, m in enumerate(sol):
        if i % 2 == 1:                  # opponent to move
            opp_points += 1
            n = len(pos.legal(limit=None if not forced else 2))
            if n > 1:
                forced = False
            max_choices = max(max_choices, n)
        undo.append(pos.make(m))
    main_final_material = pos.material(user_white)
    for u in reversed(undo): pos.unmake(u)
    if forced:
        return 'A', user_moves, opp_points, max_choices
    # Tier B / C: same user sequence against every defence
    user_seq = sol[0::2]
    budget = [NODE_CAP]
    def rec(k):                         # k = index of the user move to play now
        budget[0] -= 1
        if budget[0] < 0: raise OverflowError
        m = user_seq[k]
        if not pos.is_legal(m):
            return False
        u = pos.make(m)
        try:
            if k == len(user_seq) - 1:
                if is_mate:
                    return pos.in_check() and not pos.legal(limit=1)
                if not pos.legal(limit=1):         # mate or stalemate
                    return pos.in_check()
                return pos.material(user_white) >= main_final_material
            replies = pos.legal()
            if not replies:
                return False                       # game ended early: line not playable as premoves
            for r in replies:
                ur = pos.make(r)
                ok = rec(k + 1)
                pos.unmake(ur)
                if not ok: return False
            return True
        finally:
            pos.unmake(u)
    try:
        ok = rec(0)
    except OverflowError:
        return 'X', user_moves, opp_points, max_choices
    if ok:
        return ('B' if is_mate else 'C'), user_moves, opp_points, max_choices
    return '-', user_moves, opp_points, max_choices

def run(src, dst, start, end):
    """process byte range [start, end) of the CSV; write one result line per puzzle"""
    with open(src, 'rb') as f, open(dst, 'w', newline='') as out:
        if start == 0:
            f.readline()               # header
        else:
            f.seek(start - 1)
            if f.read(1) != b'\n': f.readline()
        w = csv.writer(out)
        while f.tell() < end:
            line = f.readline()
            if not line: break
            row = line.decode('utf-8').rstrip('\r\n').split(',')
            pid, fen, mv, rating, rd, pop, plays, themes, url, opening = row[:10]
            themes_l = themes.split()
            is_mate = any(t.startswith('mate') for t in themes_l)
            try:
                tier, um, op, mc = analyse(fen, mv.split(), is_mate)
            except Exception as e:
                tier, um, op, mc = 'E', 0, 0, 0
            if tier in ('A', 'B', 'C', 'X', 'E'):
                w.writerow(row[:10] + [tier, um, op, mc])
            else:
                w.writerow([pid, '', '', rating, '', '', '', themes, '', opening, tier, um, op, mc])

def run_all(src, outdir, workers=None):
    import multiprocessing
    workers = workers or multiprocessing.cpu_count()
    os.makedirs(outdir, exist_ok=True)
    size = os.path.getsize(src)
    n = workers * 8
    step = size // n + 1
    jobs = [(src, os.path.join(outdir, 'parte_%03d.csv' % i), i * step, min(size, (i + 1) * step)) for i in range(n)]
    with multiprocessing.Pool(workers) as pool:
        for k, _ in enumerate(pool.imap(_job, jobs), 1):
            print('bucata %d / %d gata' % (k, n), flush=True)
    import premove_stats
    premove_stats.main(src, outdir, [j[1] for j in jobs])
    for j in jobs: os.remove(j[1])
    print('gata:', outdir)

def _job(j):
    run(*j)

if __name__ == '__main__':
    if sys.argv[1] == 'all':
        run_all(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else None)
    elif sys.argv[1] == 'test':
        selftest()
    elif sys.argv[1] == 'run':
        run(sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]))
