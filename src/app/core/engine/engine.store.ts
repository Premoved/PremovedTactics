import { Injectable, computed, effect, signal } from '@angular/core';
import { DrawShape } from '@lichess-org/chessground/draw';
import { Key } from '@lichess-org/chessground/types';
import { Chess } from 'chess.js';
import {
	DeviceCapabilities,
	SEARCH_TIME_STEPS,
	maxThreads,
	readDeviceCapabilities,
	recommendedHashMb,
	recommendedThreads,
	unsupportedReason,
} from './engine-capabilities';
import { DEFAULT_ENGINE_ID, EngineDefinition, engineById } from './engine-catalogue';
import { EngineTransport, createWasmEngine } from './engine-transport';
import { EngineLine, parseInfoLine, parseUciMove } from './uci';
import { UciSession } from './uci-session';

export interface EngineSettings {
	readonly searchSeconds: number;
	readonly multiPv: number;
	readonly threads: number;
	readonly hashMb: number;
}

export type EngineStatus = 'off' | 'loading' | 'ready' | 'searching' | 'failed';

/** A position the engine has nothing to say about: the game is over on the board. */
export type TerminalState = 'checkmate' | 'stalemate' | 'draw' | null;

const ARROW_WIDTHS = [13, 10, 8, 6, 5];
const ENABLED_KEY = 'premovedtactics.engine';
const SETTINGS_KEY = 'premovedtactics.engine-settings';

/**
 * PremovedPrep's EngineStore (same catalogue, settings and search), with two differences for Tactics:
 * the page sets the position, and sets none while the puzzle is being solved, so the engine can only run
 * after the line is submitted; and a finished position (mate, stalemate) is reported instead of searched.
 */
@Injectable()
export class EngineStore {
	/** The position to analyse; null while analysis is not allowed. */
	readonly position = signal<string | null>(null);

	readonly capabilities: DeviceCapabilities = readDeviceCapabilities();

	private readonly stored = readStored();
	private readonly wanted = signal(readEnabled());
	private readonly _definition = signal<EngineDefinition>(engineById(this.stored?.engine ?? DEFAULT_ENGINE_ID));
	private readonly _status = signal<EngineStatus>('off');
	private readonly _error = signal<string | null>(null);
	private readonly _lines = signal<readonly EngineLine[]>([]);
	private readonly _depth = signal(0);
	private readonly _hoveredLine = signal<number | null>(null);
	private readonly _arrowsVisible = signal(false);
	private readonly _settings = signal<EngineSettings>(
		this.stored?.settings ?? this.defaultSettings(engineById(this.stored?.engine ?? DEFAULT_ENGINE_ID)),
	);

	readonly allowed = computed(() => this.position() !== null);
	readonly enabled = computed(() => this.wanted() && this.allowed());
	readonly definition = this._definition.asReadonly();
	readonly status = this._status.asReadonly();
	readonly error = this._error.asReadonly();
	readonly settings = this._settings.asReadonly();
	readonly depth = this._depth.asReadonly();
	readonly arrowsVisible = this._arrowsVisible.asReadonly();

	/** The position the lines belong to. */
	readonly searchedFen = signal('');

	readonly terminal = computed<TerminalState>(() => terminalState(this.position()));

	readonly lines = computed(() => [...this._lines()].sort((a, b) => a.multipv - b.multipv));
	readonly best = computed<EngineLine | null>(() => this.lines()[0] ?? null);

	readonly boardShapes = computed<DrawShape[]>(() => {
		if (!this.enabled()) return [];
		const hovered = this._hoveredLine();
		const lines = this.lines();
		if (!this._arrowsVisible()) {
			const one = lines.find((line) => line.multipv === hovered);
			return one ? [arrowFor(one, 0)] : [];
		}
		return lines.map((line, rank) => arrowFor(line, line.multipv === hovered ? 0 : rank));
	});

	readonly maxThreads = computed(() => maxThreads(this.capabilities, this._definition()));
	readonly recommendedThreads = computed(() => recommendedThreads(this.capabilities, this._definition()));
	readonly recommendedHashMb = computed(() => recommendedHashMb(this.capabilities, this._definition()));
	readonly unsupported = computed(() => unsupportedReason(this._definition(), this.capabilities));
	readonly displayName = computed(() => this._definition().shortLabel);
	readonly searchTimeSteps = SEARCH_TIME_STEPS;

	private transport: EngineTransport | null = null;
	private loadedKey = '';
	private session: UciSession | null = null;
	private readonly recentOutput: string[] = [];

	constructor() {
		effect(() => {
			const enabled = this.enabled();
			const definition = this._definition();
			const settings = this._settings();
			const fen = this.position();
			if (!enabled || fen === null) {
				this.shutDown();
				return;
			}
			this.start(definition, settings, fen);
		});
	}

	setEnabled(enabled: boolean): void {
		this.wanted.set(enabled);
		try {
			localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0');
		} catch {
			// Kept for this session.
		}
	}

	toggle(): void {
		if (!this.allowed()) return;
		this.setEnabled(!this.wanted());
	}

	selectEngine(id: string): void {
		const definition = engineById(id);
		if (definition.id === this._definition().id) return;
		this._definition.set(definition);
		this._settings.set(this.defaultSettings(definition));
		this.store();
	}

	setHoveredLine(multipv: number | null): void {
		this._hoveredLine.set(multipv);
	}

	toggleArrows(): void {
		this._arrowsVisible.update((on) => !on);
	}

	updateSettings(patch: Partial<EngineSettings>): void {
		this._settings.update((current) => ({ ...current, ...patch }));
		this.store();
	}

	dispose(): void {
		this.shutDown();
	}

	private defaultSettings(definition: EngineDefinition): EngineSettings {
		return {
			searchSeconds: Infinity,
			multiPv: 2,
			threads: recommendedThreads(this.capabilities, definition),
			hashMb: recommendedHashMb(this.capabilities, definition),
		};
	}

	private start(definition: EngineDefinition, settings: EngineSettings, fen: string): void {
		const reason = unsupportedReason(definition, this.capabilities);
		if (reason) {
			this.shutDown();
			this._status.set('failed');
			this._error.set(reason);
			return;
		}

		if (this.transport && this.loadedKey === this.keyFor(definition, settings)) {
			this.search(fen);
			return;
		}

		this.shutDown();
		this._status.set('loading');
		this._error.set(null);
		this.loadedKey = this.keyFor(definition, settings);
		if (!definition.worker) return;

		this.transport = createWasmEngine(
			baseUrl() + definition.worker,
			(line) => this.onLine(line),
			(message) => {
				this._status.set('failed');
				this._error.set(this.withEngineOutput(message));
			},
		);

		const setOptions: string[] = [];
		if (definition.threads) setOptions.push(`name Threads value ${settings.threads}`);
		setOptions.push(`name Hash value ${settings.hashMb}`);
		setOptions.push(`name MultiPV value ${settings.multiPv}`);

		this.session = new UciSession(
			{
				send: (command) => this.transport?.send(command),
				onIdle: () => this._status.set('ready'),
				onWarning: (message) => this.onEngineWarning(message),
			},
			{ setOptions },
		);
		this.session.begin();
		this.search(fen);
	}

	// What has to change for the engine to be rebuilt.
	private keyFor(definition: EngineDefinition, settings: EngineSettings): string {
		return [definition.id, settings.threads, settings.hashMb, settings.multiPv].join('|');
	}

	private search(fen: string): void {
		if (!this.session) return;
		this._lines.set([]);
		this._depth.set(0);
		this.searchedFen.set(fen);

		// A finished game has no move to search: the lines panel says how it ended instead.
		// The short search only stops the previous one; its output is ignored.
		if (terminalState(fen)) {
			this.session.search(fen, 50);
			this._status.set('ready');
			return;
		}

		this._status.set('searching');
		const seconds = this._settings().searchSeconds;
		this.session.search(fen, Number.isFinite(seconds) ? seconds * 1000 : null);
	}

	private onEngineWarning(message: string): void {
		this.recentOutput.push(`[engine] ${message}`);
		if (this.recentOutput.length > 12) this.recentOutput.shift();
		console.warn(`[engine] ${message}`);
	}

	private withEngineOutput(message: string): string {
		const tail = this.recentOutput.filter((line) => line.trim().length > 0).slice(-3);
		return tail.length > 0 ? `${message}\n${tail.join('\n')}` : message;
	}

	private onLine(line: string): void {
		this.recentOutput.push(line);
		if (this.recentOutput.length > 12) this.recentOutput.shift();

		this.session?.line(line);
		if (!this.session?.acceptsInfo) return;
		if (terminalState(this.searchedFen())) return;

		const parsed = parseInfoLine(line);
		if (!parsed) return;

		this._depth.set(parsed.depth);
		this._lines.update((lines) => [...lines.filter((existing) => existing.multipv !== parsed.multipv), parsed]);
	}

	private shutDown(): void {
		this.session?.dispose();
		this.session = null;
		this.transport?.dispose();
		this.transport = null;
		this.loadedKey = '';
		this._lines.set([]);
		this._depth.set(0);
		this._status.set('off');
		this._error.set(null);
	}

	private store(): void {
		const settings = this._settings();
		try {
			localStorage.setItem(
				SETTINGS_KEY,
				JSON.stringify({
					engine: this._definition().id,
					settings: { ...settings, searchSeconds: Number.isFinite(settings.searchSeconds) ? settings.searchSeconds : null },
				}),
			);
		} catch {
			// Kept for this session.
		}
	}
}

function arrowFor(line: EngineLine, rank: number): DrawShape {
	const move = parseUciMove(line.pv[0] ?? '');
	return {
		orig: (move?.from ?? 'a1') as Key,
		dest: (move?.to ?? 'a1') as Key,
		brush: 'engine',
		modifiers: { lineWidth: ARROW_WIDTHS[Math.min(rank, ARROW_WIDTHS.length - 1)] },
	};
}

function terminalState(fen: string | null): TerminalState {
	if (!fen) return null;
	try {
		const chess = new Chess(fen);
		if (chess.isCheckmate()) return 'checkmate';
		if (chess.isStalemate()) return 'stalemate';
		if (chess.isInsufficientMaterial()) return 'draw';
	} catch {
		// Not a position chess.js accepts: let the engine answer.
	}
	return null;
}

function readEnabled(): boolean {
	try {
		return localStorage.getItem(ENABLED_KEY) === '1';
	} catch {
		return false;
	}
}

interface StoredEngine {
	readonly engine: string;
	readonly settings: EngineSettings;
}

function readStored(): StoredEngine | null {
	try {
		const raw = localStorage.getItem(SETTINGS_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as {
			engine?: string;
			settings?: { searchSeconds?: number | null; multiPv?: number; threads?: number; hashMb?: number };
		};
		const s = parsed.settings;
		if (!parsed.engine || !s || typeof s.multiPv !== 'number' || typeof s.threads !== 'number' || typeof s.hashMb !== 'number') {
			return null;
		}
		return {
			engine: parsed.engine,
			settings: {
				searchSeconds: typeof s.searchSeconds === 'number' ? s.searchSeconds : Infinity,
				multiPv: s.multiPv,
				threads: s.threads,
				hashMb: s.hashMb,
			},
		};
	} catch {
		return null;
	}
}

function baseUrl(): string {
	const base = document.baseURI;
	return base.endsWith('/') ? base : `${base}/`;
}

/** The engine the player chose, or the default: the one to keep for offline use. */
export function storedEngine(): EngineDefinition {
	return engineById(readStored()?.engine ?? DEFAULT_ENGINE_ID);
}
