#!/usr/bin/env python3
"""Statistica pentru rezultatele lui premove_filter.py.
Folosire: python premove_stats.py <lichess_db_puzzle.csv> <folder_iesire> <rezultat1.csv> [rezultat2.csv ...]
Rezultatele trebuie date in ordinea in care au fost generate (aceeasi ordine ca fisierul sursa)."""
import csv, sys, os, json, collections
def outcome(th):
    if any(t.startswith('mate') for t in th): return 'victorie (mat)'
    if 'crushing' in th: return 'victorie (castig decisiv)'
    if 'advantage' in th: return 'victorie (avantaj)'
    if 'equality' in th: return 'remiza / egalare'
    return 'fara tema de rezultat'
def rb(r):
    r = int(r)
    for lim, lab in ((1000, '<1000'), (1400, '1000-1399'), (1800, '1400-1799'), (2200, '1800-2199'), (2600, '2200-2599')):
        if r < lim: return lab
    return '>=2600'
def main(src, outdir, results):
    os.makedirs(outdir, exist_ok=True)
    C = collections.Counter
    S = collections.defaultdict(C)
    HDR = ['PuzzleId','FEN','Moves','Rating','RatingDeviation','Popularity','NbPlays','Themes','GameUrl','OpeningTags','Tier','UserMoves','OpponentTurns','MaxOpponentChoices','FullmoveAtPuzzle']
    names = {'A': 'nivel_A_complet_fortat.csv', 'B': 'nivel_B_premove_sigur_mat.csv', 'C': 'nivel_C_candidati_euristic.csv', 'N': 'nucleu_premove_A2plus_si_B.csv'}
    fh = {k: open(os.path.join(outdir, v), 'w', newline='', encoding='utf-8') for k, v in names.items()}
    W = {k: csv.writer(v) for k, v in fh.items()}
    for w in W.values(): w.writerow(HDR)
    s = open(src, encoding='utf-8'); s.readline()
    for rf in results:
        for r in csv.reader(open(rf, encoding='utf-8')):
            line = s.readline().rstrip('\r\n').split(',')
            assert line[0] == r[0], 'rezultatele nu sunt in ordinea fisierului sursa'
            th = line[7].split(); op = line[9]; full = int(line[1].split()[5])
            t = r[10]; um = int(r[11]); rt = int(line[3])
            good = int(line[5]) >= 80 and int(line[6]) >= 1000
            keys = [t, 'TOTAL']
            if (t == 'A' and um >= 2) or t == 'B': keys.append('NUCLEU')
            for k in keys:
                S['count'][k] += 1
                S['outcome:' + outcome(th)][k] += 1
                S['len:' + (str(um) if um < 5 else '5+')][k] += 1
                S['rating:' + rb(rt)][k] += 1
                if op: S['cu deschidere'][k] += 1
                if full < 25: S['pozitie inainte de mutarea 25'][k] += 1
                if op and full < 25: S['cu deschidere si < 25 mutari'][k] += 1
                if good: S['populare (Popularity>=80, NbPlays>=1000)'][k] += 1
                if um >= 3: S['>=3 mutari ale tale'][k] += 1
                if um >= 3 and rt >= 1800: S['>=3 mutari si rating>=1800'][k] += 1
                for x in th:
                    if x.startswith('mateIn'): S['mat:' + x][k] += 1
            row = line[:10] + [t, um, r[12], r[13], full]
            if t in W: W[t].writerow(row)
            if 'NUCLEU' in keys: W['N'].writerow(row)
    for f in fh.values(): f.close()
    json.dump({k: dict(v) for k, v in S.items()}, open(os.path.join(outdir, 'statistica.json'), 'w'), indent=1)
    return S
if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
