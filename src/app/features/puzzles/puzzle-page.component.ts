import {
	AfterViewInit,
	Component,
	DestroyRef,
	ElementRef,
	HostListener,
	computed,
	effect,
	inject,
	signal,
	untracked,
	viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Chessground } from '@lichess-org/chessground';
import { Api } from '@lichess-org/chessground/api';
import { read as readFen } from '@lichess-org/chessground/fen';
import { DrawBrush, DrawShape } from '@lichess-org/chessground/draw';
import { arrowBrushes } from '../../core/models/preferences.model';
import { Color, Key, MoveMetadata, Piece, Pieces, Role } from '@lichess-org/chessground/types';
import { PreferencesStore } from '../../core/services/preferences.store';
import { MoveSoundService, soundForSan } from '../../core/sound/move-sound.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { NetworkService } from '../../core/offline/network.service';
import { OfflineStore } from '../../core/offline/offline.store';
import { ALL_LENGTHS, PuzzleRepository } from '../../core/puzzles/puzzle-repository.service';
import { Attempt, AttemptMode, HistoryStore, TrainingMode } from '../../core/puzzles/history.store';
import { SessionService } from '../../core/config/session.service';
import { clearUnfinished, readUnfinished, saveUnfinished } from '../../core/puzzles/unfinished';
import { signInUrl } from '../../core/config/premoved';
import { LadderService, LadderWeek, isLadderRef } from '../../core/puzzles/ladder';
import { DIFFICULTIES, TrainerSettingsStore } from '../../core/puzzles/trainer-settings.store';
import { BoardImageService } from '../../core/board/board-image.service';
import { isProvisional } from '../../core/puzzles/rating';
import { Puzzle, parseRefKey, phaseName, shownThemes, themeName } from '../../core/puzzles/puzzle.model';
import {
	CellState,
	EnteredMove,
	PreparedPuzzle,
	Verdict,
	judge,
	moveNumberLabel,
	prepare,
} from '../../core/puzzles/solution';
import { PROMOTION_ROLES, isPromotion, premoveDests, premoveLabel, roleLetter, uciOf } from '../../core/puzzles/premove';
import { AnalysisTree, LineToken, TreeNode, variationTokens } from '../../core/puzzles/analysis-tree';
import { EngineStore } from '../../core/engine/engine.store';
import { UciMove } from '../../core/engine/uci';
import { EngineBarComponent } from './engine/engine-bar.component';
import { EngineLinesComponent } from './engine/engine-lines.component';
import { EngineSettingsComponent } from './engine/settings/engine-settings.component';
import { Chess } from 'chess.js';

type Phase = 'loading' | 'intro' | 'input' | 'checking' | 'result' | 'empty' | 'error';
type Tab = 'scoresheet' | 'info';

interface Cell {
	readonly text: string;
	readonly state: CellState | 'current';
	readonly tag?: string;
}

interface Row {
	readonly number: string;
	readonly mine: Cell;
	readonly reply: Cell;
}

interface ResultCell {
	readonly node: TreeNode | null;
	readonly text: string;
	readonly state: CellState;
	readonly tag?: string;
	/** The solver's own move where the line went wrong, kept in red beside the right one. */
	readonly wrong?: string;
}

interface ResultRow {
	readonly number: string;
	readonly mine: ResultCell;
	readonly reply: ResultCell;
	readonly variations: readonly (readonly LineToken[])[];
}

interface PendingPromotion {
	readonly orig: Key;
	readonly dest: Key;
	readonly before: Pieces;
	readonly file: number;
	readonly color: Color;
}

const MIN_BOARD_PX = 260;
const MAX_BOARD_PX = 640;
const TOOLS_ROW_PX = 44;
const BAR_GAP_PX = 16;
const NARROW_HYSTERESIS_PX = 24;
// The right move after a miss: chessground's green, apart from the user's own drawing brushes.
const OUTCOME_BRUSH: DrawBrush = { key: 'outcome', color: '#15781B', opacity: 1, lineWidth: 10 };
const ENGINE_BRUSH = { key: 'engine', color: '#3d78ad', opacity: 1, lineWidth: 10 };

/** Without the length hint, a line can still not run longer than this. */
const OPEN_LINE_LIMIT = 8;
const PLY_DELAY_MS = 480;
const SETUP_DELAY_MS = 650;
const PANEL_KEY = 'premovedtactics.panelWidth';

@Component({
	selector: 'app-puzzle-page',
	standalone: true,
	imports: [NgTemplateOutlet, EngineBarComponent, EngineLinesComponent, EngineSettingsComponent],
	providers: [EngineStore],
	templateUrl: './puzzle-page.component.html',
	styleUrls: ['./puzzle-page.component.scss', './puzzle-page.tools.scss'],
	// On a phone, after submitting, the whole page scrolls; only the bottom bar stays in place.
	host: { '[class.page-scroll]': "viewport.isMobile() && phase() === 'result'" },
})
export class PuzzlePageComponent implements AfterViewInit {
	readonly prefs = inject(PreferencesStore);
	readonly history = inject(HistoryStore);
	readonly session = inject(SessionService);
	readonly trainer = inject(TrainerSettingsStore);
	readonly viewport = inject(ViewportService);
	readonly network = inject(NetworkService);
	readonly offline = inject(OfflineStore);
	private readonly repository = inject(PuzzleRepository);
	private readonly sounds = inject(MoveSoundService);
	private readonly route = inject(ActivatedRoute);
	private readonly ladder = inject(LadderService);
	readonly engine = inject(EngineStore);
	readonly engineSettingsOpen = signal(false);
	private readonly router = inject(Router);
	private readonly boardImage = inject(BoardImageService);

	/** The board tools (flip, coordinates, copy FEN, save as JPG), shown by the ≡ button as in PremovedPrep. */
	readonly toolsOpen = signal(false);
	readonly fenCopied = signal(false);
	readonly showCoordinates = signal(this.prefs.coordinates());
	readonly difficulties = DIFFICULTIES;

	private readonly boardHost = viewChild<ElementRef<HTMLElement>>('board');
	private readonly boardSquare = viewChild<ElementRef<HTMLElement>>('boardSquare');
	private readonly boardRow = viewChild<ElementRef<HTMLElement>>('boardRow');
	private readonly boardPane = viewChild<ElementRef<HTMLElement>>('boardPane');

	/**
	 * PremovedPrep's two layouts for the board tools: beside the board, as a column ending level with the
	 * arrows; or, when the board's side is too narrow for that column (and always on a phone), the ≡ button
	 * joins the arrows and the four tools open in one row under them.
	 */
	readonly boardNarrow = signal(this.viewport.isMobile());
	private narrowAt: number | null = null;
	private api?: Api;

	readonly phase = signal<Phase>('loading');
	readonly tab = signal<Tab>('scoresheet');
	readonly puzzle = signal<Puzzle | null>(null);
	readonly prepared = signal<PreparedPuzzle | null>(null);
	readonly puzzleMode = signal<AttemptMode>('rated');
	/** In the weekly ladder: the week and the puzzle being played. */
	readonly ladderStep = signal<{ week: LadderWeek; index: number } | null>(null);
	readonly entered = signal<readonly EnteredMove[]>([]);
	private fenStack: string[] = [];
	readonly verdict = signal<Verdict | null>(null);
	/** While the line replays after submitting: how many plies are on the board so far. */
	readonly revealed = signal(0);
	readonly attempt = signal<Attempt | null>(null);
	readonly orientation = signal<Color>('white');
	/** After submitting: the solution as a move tree, and the node on the board. */
	private tree: AnalysisTree | null = null;
	readonly current = signal<TreeNode | null>(null);
	/** Bumped when the tree gains a node, so the scoresheet redraws. */
	private readonly treeVersion = signal(0);
	private outcomeShapes: DrawShape[] = [];
	readonly promotion = signal<PendingPromotion | null>(null);
	readonly filterOpen = signal(false);
	readonly matching = signal<number | null>(null);
	readonly copied = signal(false);

	private startedAt = 0;
	private stoppedAt = 0;
	/** When the page went out of view during a ladder puzzle: that pause is not solving time. */
	private hiddenAt = 0;
	readonly now = signal(Date.now());
	private timers: ReturnType<typeof setTimeout>[] = [];
	private loadToken = 0;

	readonly allLengths = ALL_LENGTHS;
	readonly promotionRoles = PROMOTION_ROLES;
	/** The Practice rating slider: the whole set's range, and the part chosen. */
	/**
	 * Where the two rating thumbs were left. Either thumb can pass the other: the range is always the lower
	 * and the higher of the two, so the thumbs never lock against each other.
	 */
	private readonly thumbs = signal<{ readonly a: number; readonly b: number } | null>(null);

	readonly ratingRange = computed(() => {
		const bounds = this.repository.ratingBounds();
		if (!bounds) return null;
		const settings = this.trainer.settings();
		const span = Math.max(1, bounds.max - bounds.min);
		const clamp = (value: number) => Math.max(bounds.min, Math.min(bounds.max, value));
		const low = clamp(settings.minRating ?? bounds.min);
		const high = clamp(settings.maxRating ?? bounds.max);
		const from = Math.min(low, high);
		const to = Math.max(low, high);
		// The thumbs as placed, while they still describe the saved range; otherwise the range's two ends.
		const placed = this.thumbs();
		const ends = placed && rangeEnds(placed.a, placed.b, bounds);
		const matches = placed && ends && ends.from === (settings.minRating ?? null) && ends.to === (settings.maxRating ?? null);
		return {
			min: bounds.min,
			max: bounds.max,
			from,
			to,
			a: matches ? placed.a : from,
			b: matches ? placed.b : to,
			fromPercent: ((from - bounds.min) / span) * 100,
			toPercent: ((to - bounds.min) / span) * 100,
		};
	});

	readonly panelWidth = signal(readPanelWidth());
	readonly resizing = signal(false);

	readonly length = computed(() => this.prepared()?.length ?? 0);
	/** "3 moves"; in the weekly ladder the top level reads "5+ moves", as on the ladder page, until the result. */
	readonly lengthText = computed(() =>
		this.ladderStep() && this.length() >= 5 && this.phase() !== 'result' ? '5+ moves' : `${this.length()} moves`,
	);
	readonly side = computed<Color>(() => this.prepared()?.side ?? 'white');
	readonly lineLimit = computed(() => (this.prefs.showLength() ? this.length() : OPEN_LINE_LIMIT));
	// Only the whole line can be submitted: as many moves as the solution has.
	readonly canSubmit = computed(
		() => this.phase() === 'input' && this.length() > 0 && this.entered().length >= this.length(),
	);
	readonly reviewing = computed(() => this.phase() === 'result');
	readonly atStart = computed(() => !this.current()?.parent);
	readonly atEnd = computed(() => !this.current()?.children.length);

	readonly elapsedMs = computed(() => {
		const phase = this.phase();
		if (!this.startedAt || phase === 'loading' || phase === 'intro') return 0;
		const end = phase === 'input' ? this.now() : this.stoppedAt;
		return Math.max(0, end - this.startedAt);
	});

	readonly clock = computed(() => formatClock(this.elapsedMs()));

	readonly lengthLabel = computed(() => {
		const lengths = this.trainer.lengths();
		if (lengths.length === ALL_LENGTHS.length) return 'Any length';
		return 'Length: ' + lengths.map((value) => (value === 5 ? '5+' : String(value))).join(', ');
	});

	readonly rows = computed<readonly Row[]>(() => {
		const prepared = this.prepared();
		if (!prepared) return [];
		const verdict = this.verdict();
		const phase = this.phase();

		if (verdict && phase === 'checking') {
			return this.replayRows(prepared, verdict);
		}

		const entered = this.entered();
		const count = this.prefs.showLength()
			? prepared.length
			: Math.min(OPEN_LINE_LIMIT, Math.max(entered.length + (entered.length < OPEN_LINE_LIMIT ? 1 : 0), 1));
		const rows: Row[] = [];
		for (let index = 0; index < count; index++) {
			const move = entered[index];
			const current = index === entered.length && phase === 'input';
			const lastOfLine = this.prefs.showLength() && index === prepared.length - 1;
			rows.push({
				number: moveNumberLabel(prepared, index),
				mine: move
					? { text: move.label, state: 'pending', tag: 'premove' }
					: { text: '', state: current ? 'current' : 'empty', tag: current ? 'your move' : undefined },
				reply: { text: lastOfLine ? '' : '…', state: 'pending' },
			});
		}
		return rows;
	});

	/** What replaces the instruction after submitting, as on Lichess: the outcome in a word or two. */
	readonly feedback = computed(() => {
		const verdict = this.verdict();
		const prepared = this.prepared();
		if (!verdict || !prepared || this.phase() !== 'result') return null;
		const at = prepared.firstMoveNumber + (verdict.failedAt ?? 0);
		if (verdict.solved) {
			return { solved: true, title: 'Success!', detail: verdict.alternativeMate ? 'Your last move mates too.' : '' };
		}
		return {
			solved: false,
			title: 'Puzzle failed',
			detail: verdict.wrong ? `Move ${at} lets the opponent escape.` : `The line stops before move ${at}.`,
		};
	});

	/** Rating points won or lost by the last submitted line; null when it was not rated. */
	readonly ratingDelta = computed<number | null>(() => {
		const attempt = this.attempt();
		if (this.phase() !== 'result' || !attempt || attempt.before === null || attempt.after === null) return null;
		const delta = attempt.after - attempt.before;
		return delta === 0 ? null : delta;
	});

	readonly info = computed(() => {
		const puzzle = this.puzzle();
		const prepared = this.prepared();
		if (!puzzle || !prepared) return null;
		return {
			id: puzzle.id,
			rating: puzzle.rating,
			themes: shownThemes(puzzle).map(themeName),
			phase: phaseName(puzzle),
			// OpeningTags lists the family, then ever narrower variations: the last one is the most precise.
			opening: puzzle.opening ? (puzzle.opening.split(' ').pop() ?? '').replace(/_/g, ' ') : '',
			gameUrl: `https://lichess.org/${puzzle.game}`,
			trainingUrl: `https://lichess.org/training/${puzzle.id}`,
			analysisUrl: `https://lichess.org/analysis/standard/${prepared.startFen.replace(/ /g, '_')}`,
			fen: prepared.startFen,
			tier:
				puzzle.tier === 'A'
					? 'Forced: every reply of the opponent is the only legal move.'
					: puzzle.tier === 'B'
						? 'Premove-safe: the same moves mate against every defence.'
						: 'Engine-checked: the same moves keep the win against every defence.',
		};
	});

	readonly playerRating = computed(() => this.history.rating());
	readonly provisional = computed(() => isProvisional(this.history.rating()));

	constructor() {
		const destroyRef = inject(DestroyRef);
		document.addEventListener('visibilitychange', this.onVisibility);
		window.addEventListener('pagehide', this.onPageHide);
		const tick = setInterval(() => {
			if (this.phase() === 'input') this.now.set(Date.now());
		}, 1000);
		destroyRef.onDestroy(() => {
			this.keepLadderTime();
			document.removeEventListener('visibilitychange', this.onVisibility);
			window.removeEventListener('pagehide', this.onPageHide);
			this.engine.dispose();
			clearInterval(tick);
			this.clearTimers();
			this.api?.destroy();
			this.resizeObserver?.disconnect();
		});

		// Engine arrows on top of the marks left by a wrong line.
		effect(() => {
			const shapes = this.engine.boardShapes();
			untracked(() => this.api?.setAutoShapes([...this.outcomeShapes, ...shapes]));
		});

		// Board preferences change the live board without reloading the puzzle.
		effect(() => {
			const coordinates = this.showCoordinates();
			this.prefs.pieceSet();
			this.prefs.boardThemeId();
			untracked(() => {
				this.api?.set({ coordinates });
				this.api?.redrawAll();
			});
		});

		// New brush colours from Preferences apply to the arrows already drawn too.
		effect(() => {
			const colours = this.prefs.arrowColors();
			untracked(() => {
				if (!this.api) return;
				Object.assign(this.api.state.drawable.brushes, arrowBrushes(colours));
				this.api.redrawAll();
			});
		});

		// A change in Preferences resets the board tools' coordinates switch.
		effect(() => {
			const coordinates = this.prefs.coordinates();
			untracked(() => this.showCoordinates.set(coordinates));
		});

		effect(() => {
			if (!this.filterOpen()) return;
			const settings = this.trainer.settings();
			const rating = this.trainer.mode() === 'rated' ? this.history.rating().rating : this.history.practiceRating();
			untracked(() => {
				void settings;
				const windows = this.trainer.windows();
				const filter = this.trainer.filter(rating, windows[windows.length - 1]);
				void this.repository
					.count(filter)
					.then((count) => this.matching.set(count))
					.catch(() => this.matching.set(null));
			});
		});
	}

	ngAfterViewInit(): void {
		const host = this.boardHost()?.nativeElement;
		if (!host) return;
		this.api = Chessground(host, {
			coordinates: this.showCoordinates(),
			animation: { enabled: true, duration: 220 },
			highlight: { lastMove: true, check: true },
			movable: { free: false, color: undefined, showDests: true },
			premovable: { enabled: false },
			// Drawing is always on, as in PremovedPrep: right-click arrows and circles in the four brushes of
			// Preferences, while solving and while analysing.
			drawable: { enabled: true, visible: true, eraseOnMovablePieceClick: false, defaultSnapToValidMove: true },
			autoCastle: true,
			disableContextMenu: true,
		});
		// The engine's arrow brush, added to chessground's own (as PremovedPrep's board does).
		this.api.state.drawable.brushes['engine'] = ENGINE_BRUSH;
		this.api.state.drawable.brushes['outcome'] = OUTCOME_BRUSH;
		Object.assign(this.api.state.drawable.brushes, arrowBrushes(this.prefs.arrowColors()));
		this.observeSize();

		const params = this.route.snapshot.queryParamMap;
		const ref = parseRefKey(params.get('ref'));
		const id = params.get('id');
		const ladderWeek = Number(params.get('ladder'));
		if (ladderWeek > 0) {
			void this.loadLadder(ladderWeek, Number(params.get('puzzle')));
		} else if (ref && id) {
			void this.loadById(ref, id);
		} else {
			void this.loadNext();
		}
	}

	// --- loading -------------------------------------------------------------------------------

	async loadNext(): Promise<void> {
		if (this.ladderStep()) {
			this.continueLadder();
			return;
		}
		const token = ++this.loadToken;
		this.reset('loading');
		if (this.route.snapshot.queryParamMap.has('id')) {
			void this.router.navigate([], { queryParams: { id: null, ref: null }, replaceUrl: true });
		}
		try {
			await this.history.ready;
			if (token !== this.loadToken) return;
			const mode = this.trainer.mode();
			// A rated puzzle started earlier and left unanswered comes back first, until it is submitted or skipped.
			if (mode === 'rated' && (await this.resumeUnfinished(token))) return;
			if (token !== this.loadToken) return;
			const rating = mode === 'rated' ? this.history.rating().rating : this.history.practiceRating();
			const windows = this.trainer.windows();
			let puzzle: Puzzle | null = null;
			for (const window of windows) {
				puzzle = await this.repository.pick(this.trainer.filter(rating, window), this.history.seen());
				if (puzzle) break;
			}
			if (token !== this.loadToken) return;
			if (!puzzle) {
				this.phase.set('empty');
				return;
			}
			this.start(puzzle, mode);
		} catch (error) {
			if (token !== this.loadToken) return;
			this.fail(error);
		}
	}

	/** Shows the unfinished rated puzzle again, if there is one this account has not tried; true if shown. */
	private async resumeUnfinished(token: number): Promise<boolean> {
		const user = this.session.user();
		if (!user) return false;
		const unfinished = readUnfinished(user.id);
		if (!unfinished || this.history.hasAttempted(unfinished.id)) {
			clearUnfinished();
			return false;
		}
		const puzzle = await this.repository.byId(unfinished.ref, unfinished.id).catch(() => null);
		if (token !== this.loadToken) return true;
		if (!puzzle) {
			clearUnfinished();
			return false;
		}
		this.start(puzzle, 'rated');
		return true;
	}

	/** Skip: the next puzzle, and the one left is not shown again. */
	skip(): void {
		clearUnfinished();
		void this.loadNext();
	}

	/** A puzzle of the weekly ladder: only the next one, never one already tried. */
	private async loadLadder(weekNumber: number, index: number): Promise<void> {
		const token = ++this.loadToken;
		this.reset('loading');
		try {
			await this.history.ready;
			const week = await this.ladder.byNumber(weekNumber);
			if (token !== this.loadToken) return;
			if (!week || this.ladder.nextPuzzle(week) !== index) {
				void this.router.navigate(['/ladder']);
				return;
			}
			this.ladderStep.set({ week, index });
			this.start(week.puzzles[index], 'ladder');
		} catch (error) {
			if (token !== this.loadToken) return;
			this.fail(error);
		}
	}

	leaveLadder(): void {
		void this.router.navigate(['/ladder']);
	}

	// --- ladder time: from the first puzzle to the last, without the time spent away ---------------

	private readonly onVisibility = () => {
		if (!this.ladderStep() || this.phase() !== 'input') return;
		if (document.visibilityState === 'hidden') {
			this.hiddenAt = Date.now();
			this.keepLadderTime();
		} else if (this.hiddenAt) {
			this.startedAt += Date.now() - this.hiddenAt;
			this.hiddenAt = 0;
		}
	};

	private readonly onPageHide = () => this.keepLadderTime();

	/** Saves the time spent so far on an unsubmitted ladder puzzle, so Resume carries on from it. */
	private keepLadderTime(): void {
		const step = this.ladderStep();
		if (!step || this.phase() !== 'input' || !this.startedAt) return;
		const end = this.hiddenAt || Date.now();
		this.ladder.savePending(step.week.week, step.index, end - this.startedAt);
	}

	/** After a ladder puzzle, solved or not: the next one, or back to the ladder after the last. */
	continueLadder(): void {
		const current = this.ladderStep();
		if (!current) return;
		const next = this.ladder.nextPuzzle(current.week);
		if (next === null) {
			void this.router.navigate(['/ladder']);
			return;
		}
		void this.router.navigate([], { queryParams: { ladder: current.week.week, puzzle: next }, replaceUrl: true });
		void this.loadLadder(current.week.week, next);
	}

	private async loadById(ref: Parameters<PuzzleRepository['byId']>[0], id: string): Promise<void> {
		const token = ++this.loadToken;
		this.reset('loading');
		try {
			await this.history.ready;
			const puzzle = await this.repository.byId(ref, id);
			if (token !== this.loadToken) return;
			if (!puzzle) {
				// A ladder puzzle not played yet, or gone: back to the ladder rather than a random puzzle.
				if (isLadderRef(ref)) void this.router.navigate(['/ladder']);
				else void this.loadNext();
				return;
			}
			// A ladder puzzle tried again is always practice: the ladder leaves the rating alone.
			this.start(puzzle, isLadderRef(ref) || this.history.hasAttempted(puzzle.id) ? 'practice' : this.trainer.mode());
		} catch (error) {
			if (token !== this.loadToken) return;
			this.fail(error);
		}
	}

	private fail(error: unknown): void {
		console.error('PremovedTactics: the puzzles could not be loaded.', error);
		this.phase.set('error');
	}

	private reset(phase: Phase): void {
		this.clearTimers();
		this.phase.set(phase);
		this.tab.set('scoresheet');
		this.entered.set([]);
		this.verdict.set(null);
		this.attempt.set(null);
		this.promotion.set(null);
		this.copied.set(false);
		this.fenStack = [];
		this.tree = null;
		this.current.set(null);
		this.engine.position.set(null);
		this.outcomeShapes = [];
		this.api?.setAutoShapes([]);
	}

	private start(puzzle: Puzzle, mode: AttemptMode): void {
		const prepared = prepare(puzzle);
		this.puzzle.set(puzzle);
		this.prepared.set(prepared);
		this.puzzleMode.set(mode);
		this.orientation.set(prepared.side);
		const user = this.session.user();
		if (mode === 'rated' && user) saveUnfinished(user.id, puzzle);
		this.phase.set('intro');

		// The position before the opponent's last move, then that move, as in a real game.
		this.api?.set({
			fen: puzzle.fen,
			orientation: prepared.side,
			turnColor: prepared.side === 'white' ? 'black' : 'white',
			lastMove: undefined,
			check: false,
			movable: { color: undefined, dests: new Map() },
			highlight: { custom: new Map() },
			drawable: { shapes: [] },
		});
		this.later(() => {
			this.api?.set({
				fen: prepared.startFen,
				lastMove: [...prepared.setup.lastMove],
				check: prepared.setup.check ? prepared.side : false,
			});
			this.sounds.play(soundForSan(prepared.setup.san), this.prefs.sound());
			this.fenStack = [this.boardFen()];
			// A ladder puzzle left earlier goes on from the time already spent on it.
			const step = this.ladderStep();
			this.startedAt = Date.now() - (step ? this.ladder.pendingOf(step.week.week, step.index) : 0);
			this.hiddenAt = 0;
			this.now.set(this.startedAt);
			this.phase.set('input');
			this.syncInput();
		}, SETUP_DELAY_MS);
	}

	// --- entering the line ------------------------------------------------------------------------

	private boardFen(): string {
		return this.api?.getFen() ?? '';
	}

	/** Puts the board back in the state the entered premoves describe, ready for the next one. */
	private syncInput(): void {
		const api = this.api;
		const prepared = this.prepared();
		if (!api || !prepared) return;

		const fen = this.fenStack[this.fenStack.length - 1];
		const pieces = readFen(fen);
		const entered = this.entered();
		const open = entered.length < this.lineLimit();

		const custom = new Map<Key, string>();
		for (const move of entered) {
			custom.set(move.orig, 'tactics-premove');
			custom.set(move.dest, 'tactics-premove');
		}

		api.set({
			fen,
			turnColor: prepared.side,
			lastMove: entered.length ? undefined : [...prepared.setup.lastMove],
			check: entered.length ? false : prepared.setup.check ? prepared.side : false,
			highlight: { custom },
			movable: {
				color: open ? prepared.side : undefined,
				dests: open ? premoveDests(pieces, prepared.side) : new Map(),
				rookCastle: false,
				showDests: true,
				events: { after: (orig, dest, meta) => this.afterUserMove(orig, dest, meta) },
			},
		});
	}

	private afterUserMove(orig: Key, dest: Key, meta: MoveMetadata): void {
		if (this.phase() === 'result') {
			this.afterAnalysisMove(orig, dest);
			return;
		}
		if (this.phase() !== 'input') return;
		const before = readFen(this.fenStack[this.fenStack.length - 1]);
		const piece = before.get(orig);
		if (!piece) return;

		// As on chess.com, a premove may land on one of your own pieces (it may be gone by then), by drag
		// or by click: with a piece picked up, a click on any square it can go to is its premove.
		if (isPromotion(piece, dest)) {
			this.promotion.set({ orig, dest, before, file: dest.charCodeAt(0) - 97, color: piece.color });
			this.api?.set({ movable: { color: undefined } });
			return;
		}
		this.sounds.play(meta.captured ? 'capture' : 'move', this.prefs.sound());
		this.commit(orig, dest, piece, before);
	}

	choosePromotion(role: Role): void {
		const pending = this.promotion();
		if (!pending) return;
		this.promotion.set(null);
		if (this.phase() === 'result') {
			this.playAnalysis(uciOf(pending.orig, pending.dest, role));
			return;
		}
		const side = this.side();
		this.api?.setPieces(new Map([[pending.dest, { role, color: side, promoted: true } as Piece]]));
		const piece = pending.before.get(pending.orig);
		if (!piece) return;
		this.sounds.play('move', this.prefs.sound());
		this.commit(pending.orig, pending.dest, piece, pending.before, role);
	}

	cancelPromotion(): void {
		if (!this.promotion()) return;
		this.promotion.set(null);
		if (this.phase() === 'result') {
			this.showNode(this.current());
			return;
		}
		this.syncInput();
	}

	private commit(orig: Key, dest: Key, piece: Piece, before: Pieces, promotion?: Role): void {
		const label = premoveLabel(orig, dest, piece, before, promotion);
		const castle = piece.role === 'king' && orig[0] === 'e' && Math.abs(dest.charCodeAt(0) - orig.charCodeAt(0)) > 1;
		const target = castle && (dest[0] === 'h' || dest[0] === 'a') ? `${dest[0] === 'h' ? 'g' : 'c'}${dest[1]}` : dest;
		const move: EnteredMove = { orig, dest: target as Key, promotion, uci: uciOf(orig, target as Key, promotion), label };
		this.entered.update((list) => [...list, move]);
		this.fenStack.push(this.boardFen());
		this.syncInput();
	}

	undo(): void {
		if (this.phase() !== 'input' || !this.entered().length) return;
		this.entered.update((list) => list.slice(0, -1));
		this.fenStack.pop();
		this.syncInput();
	}

	clear(): void {
		if (this.phase() !== 'input' || !this.entered().length) return;
		this.entered.set([]);
		this.fenStack = this.fenStack.slice(0, 1);
		this.syncInput();
	}

	// --- checking ---------------------------------------------------------------------------------

	submit(): void {
		const puzzle = this.puzzle();
		const prepared = this.prepared();
		if (!this.canSubmit() || !puzzle || !prepared) return;

		this.stoppedAt = Date.now();
		const verdict = judge(puzzle, prepared, this.entered());
		clearUnfinished();
		this.verdict.set(verdict);
		this.attempt.set(
			this.history.record(puzzle, prepared.length, verdict.solved, verdict.failedAt, this.stoppedAt - this.startedAt, this.puzzleMode()),
		);
		const ladderStep = this.ladderStep();
		if (ladderStep) {
			this.ladder.record(ladderStep.week.week, ladderStep.index, verdict.solved ? 'solved' : 'failed', this.stoppedAt - this.startedAt);
		}
		this.phase.set('checking');

		// Replay from the puzzle position: the right moves with their replies, up to the first mistake.
		const stop = verdict.alternativeMate
			? (verdict.playedSan.length - 1) * 2
			: verdict.solved
				? prepared.line.length
				: (verdict.failedAt ?? 0) * 2;
		this.api?.set({
			fen: prepared.startFen,
			turnColor: prepared.side,
			lastMove: [...prepared.setup.lastMove],
			check: false,
			highlight: { custom: new Map() },
			movable: { color: undefined, dests: new Map() },
		});

		this.revealed.set(0);
		for (let ply = 0; ply < stop; ply++) {
			this.later(() => {
				this.showPly(ply + 1, true);
				this.revealed.set(ply + 1);
			}, PLY_DELAY_MS * (ply + 1));
		}
		this.later(() => {
			if (verdict.alternativeMate) {
				this.showAlternativeMate(verdict);
			}
			this.tree = new AnalysisTree(prepared);
			const attempt = this.tree.addAttempt(verdict, this.entered());
			this.treeVersion.update((v) => v + 1);
			this.phase.set('result');
			this.showNode(verdict.alternativeMate && attempt ? attempt : this.tree.main[stop]);
			if (verdict.solved && this.prefs.autoNext() && !this.ladderStep()) {
				this.later(() => void this.loadNext(), 1400);
			}
		}, PLY_DELAY_MS * (stop + 1));
	}

	private showAlternativeMate(verdict: Verdict): void {
		const last = this.entered()[verdict.playedSan.length - 1];
		if (!last) return;
		this.api?.move(last.orig, last.dest);
		if (last.promotion) {
			this.api?.setPieces(new Map([[last.dest, { role: last.promotion, color: this.side(), promoted: true } as Piece]]));
		}
		this.sounds.play(soundForSan(verdict.playedSan[verdict.playedSan.length - 1] ?? ''), this.prefs.sound());
	}

	/** Index 0 is the puzzle position; index n is after the n-th ply of the solution. */
	private showPly(index: number, withSound: boolean): void {
		const prepared = this.prepared();
		if (!prepared || !this.api) return;
		if (index === 0) {
			this.api.set({
				fen: prepared.startFen,
				lastMove: [...prepared.setup.lastMove],
				check: prepared.setup.check ? prepared.side : false,
			});
			return;
		}
		const ply = prepared.line[index - 1];
		this.api.set({
			fen: ply.fen,
			lastMove: [...ply.lastMove],
			check: ply.check ? (ply.side === 'white' ? 'black' : 'white') : false,
		});
		if (withSound) this.sounds.play(soundForSan(ply.san), this.prefs.sound());
	}

	/** At the point the line went wrong: the entered move in red, the expected one as a green arrow. */
	private markOutcome(node: TreeNode): void {
		const verdict = this.verdict();
		const tree = this.tree;
		this.outcomeShapes = [];
		let custom = new Map<Key, string>();
		if (verdict && tree && !verdict.solved && verdict.failedAt !== null && tree.main[verdict.failedAt * 2] === node) {
			const expected = tree.main[verdict.failedAt * 2 + 1];
			if (verdict.wrong) {
				custom.set(verdict.wrong.orig, 'tactics-wrong');
				custom.set(verdict.wrong.dest, 'tactics-wrong');
			}
			if (expected.lastMove) {
				custom.set(expected.lastMove[1], 'tactics-expected');
				this.outcomeShapes = [{ orig: expected.lastMove[0], dest: expected.lastMove[1], brush: 'outcome' }];
			}
		} else {
			custom = new Map();
		}
		this.api?.set({ highlight: { custom } });
		this.api?.setAutoShapes([...this.outcomeShapes, ...this.engine.boardShapes()]);
	}

	// --- after submitting: the move tree ------------------------------------------------------------

	/** Puts a node of the tree on the board, playable from there by either side. */
	showNode(node: TreeNode | null, withSound = false): void {
		if (!node || !this.api) return;
		this.current.set(node);
		const chess = new Chess(node.fen);
		const turn: Color = chess.turn() === 'w' ? 'white' : 'black';
		const dests = new Map<Key, Key[]>();
		for (const move of chess.moves({ verbose: true })) {
			const list = dests.get(move.from as Key) ?? [];
			list.push(move.to as Key);
			dests.set(move.from as Key, list);
		}
		this.api.set({
			fen: node.fen,
			turnColor: turn,
			lastMove: node.lastMove ? [...node.lastMove] : undefined,
			check: node.check ? turn : false,
			movable: {
				color: turn,
				dests,
				showDests: true,
				rookCastle: false,
				events: { after: (orig, dest, meta) => this.afterUserMove(orig, dest, meta) },
			},
		});
		if (withSound && node.san) this.sounds.play(soundForSan(node.san), this.prefs.sound());
		this.engine.position.set(node.fen);
		this.markOutcome(node);
	}

	goTo(node: TreeNode | null): void {
		if (!node || this.phase() !== 'result' || node === this.current()) return;
		this.showNode(node, true);
	}

	stepBack(): void {
		this.goTo(this.current()?.parent ?? null);
	}

	stepForward(): void {
		this.goTo(this.current()?.children[0] ?? null);
	}

	toStart(): void {
		this.goTo(this.tree?.root ?? null);
	}

	toEnd(): void {
		const node = this.current();
		if (node && this.tree) this.goTo(this.tree.lineEnd(node));
	}

	private afterAnalysisMove(orig: Key, dest: Key): void {
		const node = this.current();
		if (!node) return;
		const chess = new Chess(node.fen);
		const piece = chess.get(orig as Parameters<Chess['get']>[0]);
		if (piece?.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
			this.promotion.set({
				orig,
				dest,
				before: readFen(node.fen),
				file: dest.charCodeAt(0) - 97,
				color: piece.color === 'w' ? 'white' : 'black',
			});
			return;
		}
		this.playAnalysis(orig + dest);
	}

	private playAnalysis(uci: string): void {
		const node = this.current();
		if (!node || !this.tree) return;
		const child = this.tree.play(node, uci);
		if (!child) {
			this.showNode(node);
			return;
		}
		this.treeVersion.update((v) => v + 1);
		this.showNode(child, true);
	}

	playEngineMove(move: UciMove): void {
		if (this.phase() !== 'result') return;
		this.playAnalysis(move.from + move.to + (move.promotion ?? ''));
	}

	/** The scoresheet after submitting: the solution, the solver's ticks, and every variation below its row. */
	readonly sheet = computed<readonly ResultRow[]>(() => {
		this.treeVersion();
		const tree = this.tree;
		const prepared = this.prepared();
		const verdict = this.verdict();
		if (!tree || !prepared || !verdict || this.phase() !== 'result') return [];

		const good = verdict.solved ? prepared.length : (verdict.failedAt ?? 0);
		const rows: ResultRow[] = [];
		for (let index = 0; index < prepared.length; index++) {
			const mineNode = tree.main[index * 2 + 1];
			const replyNode = tree.main[index * 2 + 2] ?? null;
			let mine: ResultCell;
			if (index < good) {
				mine = { node: mineNode, text: mineNode.san, state: 'ok', tag: '✓' };
			} else if (index === verdict.failedAt) {
				mine = { node: mineNode, text: mineNode.san, state: 'solution', wrong: verdict.wrong ? `✗ ${verdict.wrong.label}` : '✗ —' };
			} else {
				mine = { node: mineNode, text: mineNode.san, state: 'solution' };
			}
			const reply: ResultCell = replyNode
				? { node: replyNode, text: replyNode.san, state: index < good ? 'ok' : 'solution' }
				: { node: null, text: '', state: 'empty' };
			const variations: LineToken[][] = [];
			for (const parent of [tree.main[index * 2], mineNode]) {
				for (const child of parent.children) {
					if (!child.mainline) variations.push(variationTokens(child));
				}
			}
			rows.push({ number: moveNumberLabel(prepared, index), mine, reply, variations });
		}
		return rows;
	});

	/** The entered line while it replays: each move gets its tick once it is on the board. */
	private replayRows(prepared: PreparedPuzzle, verdict: Verdict): Row[] {
		const entered = this.entered();
		const shown = this.revealed();
		const rows: Row[] = [];
		const count = Math.max(entered.length, this.prefs.showLength() ? prepared.length : 0);
		for (let index = 0; index < count; index++) {
			const played = index * 2 < shown;
			const replied = index * 2 + 1 < shown;
			const move = entered[index];
			const last = index === prepared.length - 1;
			rows.push({
				number: moveNumberLabel(prepared, index),
				mine: played
					? { text: verdict.playedSan[index] ?? prepared.line[index * 2].san, state: 'ok', tag: '✓' }
					: { text: move?.label ?? '', state: move ? 'pending' : 'empty', tag: move ? 'premove' : undefined },
				reply: replied
					? { text: prepared.line[index * 2 + 1]?.san ?? '', state: 'ok' }
					: { text: last || !move ? '' : '…', state: 'pending' },
			});
		}
		return rows;
	}

	flip(): void {
		this.orientation.update((side) => (side === 'white' ? 'black' : 'white'));
		this.api?.set({ orientation: this.orientation() });
	}

	toggleCoordinates(): void {
		this.showCoordinates.update((shown) => !shown);
	}

	/** The position on the board: the one to solve, or the move selected after submitting. */
	private shownFen(): string {
		if (this.phase() === 'result') return this.current()?.fen ?? this.prepared()?.startFen ?? '';
		return this.prepared()?.startFen ?? '';
	}

	async copyBoardFen(): Promise<void> {
		const fen = this.shownFen();
		if (!fen) return;
		try {
			await navigator.clipboard.writeText(fen);
			this.fenCopied.set(true);
			this.later(() => this.fenCopied.set(false), 2000);
		} catch {
			// Clipboard refused: Puzzle info shows the FEN to select by hand.
		}
	}

	saveJpg(): void {
		const boardElement = this.boardHost()?.nativeElement.querySelector('cg-board') as HTMLElement | null;
		if (!boardElement) return;
		const id = this.puzzle()?.id;
		void this.boardImage.downloadDiagram(
			{ boardElement, blackOriented: this.orientation() === 'black', withCoordinates: this.showCoordinates() },
			id ? `premovedtactics-${id}.jpg` : 'premovedtactics.jpg',
		);
	}

	/** The same puzzle again, unrated. */
	retry(): void {
		const puzzle = this.puzzle();
		if (!puzzle) return;
		this.reset('intro');
		this.start(puzzle, 'practice');
	}

	// --- toolbar ----------------------------------------------------------------------------------

	/** Help opens in a new tab on the site; in the installed app it stays in the app (a new tab would be the browser). */
	openHelp(event: MouseEvent): void {
		if (!this.offline.installed()) return;
		event.preventDefault();
		void this.router.navigate(['/'], { fragment: 'how-to-solve' });
	}

	setMode(mode: TrainingMode): void {
		// Rated needs a connection: offline, every puzzle is practice.
		if (mode === 'rated' && !this.network.online()) return;
		// Rated needs an account: without one, the button leads to Log In.
		if (mode === 'rated' && !this.session.user()) {
			location.assign(signInUrl(location.href));
			return;
		}
		if (this.ladderStep()) {
			this.ladderStep.set(null);
			this.trainer.set('mode', mode);
			void this.router.navigate([], { queryParams: { ladder: null, puzzle: null }, replaceUrl: true });
			void this.loadNext();
			return;
		}
		if (this.trainer.mode() === mode) return;
		this.trainer.set('mode', mode);
		// Nothing entered yet: the new mode starts now. Otherwise it starts with the next puzzle.
		if (this.phase() === 'input' && !this.entered().length) {
			void this.loadNext();
		}
	}

	toggleFilter(event: Event): void {
		event.stopPropagation();
		this.filterOpen.update((open) => !open);
	}

	setRating(thumb: 'a' | 'b', raw: string): void {
		const range = this.ratingRange();
		const value = Number(raw);
		if (!range || !Number.isFinite(value)) return;
		const placed = { a: range.a, b: range.b, [thumb]: value };
		this.thumbs.set(placed);
		const ends = rangeEnds(placed.a, placed.b, range);
		this.trainer.set('minRating', ends.from);
		this.trainer.set('maxRating', ends.to);
	}

	@HostListener('document:click', ['$event'])
	onDocumentClick(event: Event): void {
		if (!this.filterOpen()) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('.filter-popover')) return;
		this.filterOpen.set(false);
	}

	async copyFen(): Promise<void> {
		const fen = this.info()?.fen;
		if (!fen) return;
		try {
			await navigator.clipboard.writeText(fen);
			this.copied.set(true);
			this.later(() => this.copied.set(false), 1600);
		} catch {
			// Clipboard refused: the FEN is on screen to select by hand.
		}
	}

	// --- keyboard ---------------------------------------------------------------------------------

	@HostListener('document:keydown', ['$event'])
	onKey(event: KeyboardEvent): void {
		const target = event.target as HTMLElement | null;
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
		// Ctrl+F (Cmd+F) flips the board, as in PremovedPrep, instead of the browser's search.
		if (event.key.toLowerCase() === 'f' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
			event.preventDefault();
			this.flip();
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return;

		switch (event.key) {
			case 'Enter':
				if (this.phase() === 'input') this.submit();
				else if (this.phase() === 'result') void this.loadNext();
				else return;
				break;
			case 'Backspace':
				if (this.promotion()) this.cancelPromotion();
				else this.undo();
				break;
			case 'Escape':
				if (this.promotion()) this.cancelPromotion();
				else if (this.filterOpen()) this.filterOpen.set(false);
				else return;
				break;
			case 'ArrowLeft':
				this.stepBack();
				break;
			case 'ArrowRight':
				this.stepForward();
				break;
			case 'Home':
				this.toStart();
				break;
			case 'End':
				this.toEnd();
				break;
			default:
				return;
		}
		event.preventDefault();
	}

	// --- layout -----------------------------------------------------------------------------------

	private resizeObserver?: ResizeObserver;

	private observeSize(): void {
		const square = this.boardSquare()?.nativeElement;
		if (!square) return;
		this.resizeObserver = new ResizeObserver(() => {
			// Next frame: changing the tools bar's size inside the callback would loop the observer.
			requestAnimationFrame(() => {
				const size = `${square.clientWidth / 8}px`;
				const row = this.boardRow()?.nativeElement;
				square.style.setProperty('--square-size', size);
				row?.style.setProperty('--square-size', size);
				this.layoutTools();
				this.api?.redrawAll();
			});
		});
		const pane = this.boardPane()?.nativeElement;
		if (pane) this.resizeObserver.observe(pane);
		this.resizeObserver.observe(square);

		// chessground caches the board's position on the page and maps clicks with it. A layout change
		// that moves the board without resizing it (the panel divider, the sidebar, a scroll inside the
		// page) leaves that cache stale, so every press first drops it, as PremovedPrep's bounds guard does.
		square.addEventListener('pointerdown', () => this.api?.state.dom.bounds.clear(), { capture: true, passive: true });
		square.addEventListener('touchstart', () => this.api?.state.dom.bounds.clear(), { capture: true, passive: true });
	}

	/** Picks the tools layout and makes the tools column as tall as the board and its arrows. */
	private layoutTools(): void {
		const pane = this.boardPane()?.nativeElement;
		const row = this.boardRow()?.nativeElement;
		const column = row?.querySelector<HTMLElement>('.board-column');
		const controls = row?.querySelector<HTMLElement>('.board-controls');
		const hint = row?.querySelector<HTMLElement>('.board-hint');
		if (!pane || !row || !column || !controls || !hint) return;

		if (this.viewport.isMobile()) {
			this.boardNarrow.set(true);
			this.narrowAt = null;
		} else {
			const style = getComputedStyle(pane);
			const width = pane.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			const height = pane.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
			const gap = parseFloat(getComputedStyle(column).rowGap) || 12;
			// The smallest board that still leaves room for a row of tools under it, as in PremovedPrep.
			const floor = Math.max(
				MIN_BOARD_PX,
				Math.min(MAX_BOARD_PX, height - controls.offsetHeight - hint.offsetHeight - 2 * gap - TOOLS_ROW_PX - gap),
			);
			const needed = floor + BAR_GAP_PX + floor * (0.78 / 8);
			if (!this.boardNarrow() && width < needed) {
				this.boardNarrow.set(true);
				this.narrowAt = needed;
			} else if (this.boardNarrow() && (this.narrowAt === null || width > this.narrowAt + NARROW_HYSTERESIS_PX)) {
				this.boardNarrow.set(false);
				this.narrowAt = null;
			}
		}

		// Wide layout: the column ends level with the arrows, so ≡ sits on their row.
		row.style.setProperty('--actions-height', `${controls.offsetTop + controls.offsetHeight - column.offsetTop}px`);
	}

	startResize(event: PointerEvent, main: HTMLElement): void {
		event.preventDefault();
		this.resizing.set(true);
		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		const move = (moveEvent: PointerEvent) => {
			const rect = main.getBoundingClientRect();
			const width = ((rect.right - moveEvent.clientX) / rect.width) * 100;
			this.panelWidth.set(Math.max(26, Math.min(55, width)));
		};
		const up = () => {
			this.resizing.set(false);
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', up);
			handle.removeEventListener('pointercancel', up);
			try {
				localStorage.setItem(PANEL_KEY, String(this.panelWidth()));
			} catch {
				// Kept for this session.
			}
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', up);
		handle.addEventListener('pointercancel', up);
	}

	// --- helpers ----------------------------------------------------------------------------------

	pieceImage(role: Role): string {
		const set = this.prefs.pieceSet();
		const color = this.promotion()?.color ?? this.side();
		return `piece/${set}/${color === 'white' ? 'w' : 'b'}${roleLetter(role)}.svg`;
	}

	promotionLeft(file: number): number {
		const column = this.orientation() === 'white' ? file : 7 - file;
		return column * 12.5;
	}

	lengthName(length: number): string {
		return length === 5 ? '5+' : String(length);
	}

	private later(task: () => void, ms: number): void {
		const timer = setTimeout(() => {
			this.timers = this.timers.filter((pending) => pending !== timer);
			task();
		}, ms);
		this.timers.push(timer);
	}

	private clearTimers(): void {
		for (const timer of this.timers) clearTimeout(timer);
		this.timers = [];
	}
}

function formatClock(ms: number): string {
	const total = Math.floor(ms / 1000);
	const minutes = Math.floor(total / 60);
	const seconds = total % 60;
	return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function readPanelWidth(): number {
	try {
		const stored = Number(localStorage.getItem(PANEL_KEY));
		return stored >= 26 && stored <= 55 ? stored : 36;
	} catch {
		return 36;
	}
}

/** The rating slider's step: a thumb within one step of an end is at that end. */
const RATING_STEP = 10;

/**
 * The saved range for two thumbs, whichever is lower. The ends of the slider mean "no limit" (null), so a
 * rebuilt set with new extremes is still covered.
 */
function rangeEnds(a: number, b: number, bounds: { min: number; max: number }): { from: number | null; to: number | null } {
	const from = Math.min(a, b);
	const to = Math.max(a, b);
	return {
		from: from <= bounds.min ? null : from,
		to: to + RATING_STEP > bounds.max ? null : to,
	};
}
