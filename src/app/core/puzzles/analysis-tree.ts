import { Chess } from 'chess.js';
import { Key } from '@lichess-org/chessground/types';
import { Side } from './puzzle.model';
import { PreparedPuzzle, Verdict } from './solution';

/**
 * The moves after a puzzle, as on Lichess: the solution is the main line, and every other move played
 * on the board (the solver's wrong move, or analysis afterwards) becomes a variation.
 */
export interface TreeNode {
	readonly id: number;
	readonly parent: TreeNode | null;
	readonly children: TreeNode[];
	readonly fen: string;
	/** Empty at the root (the puzzle position). */
	readonly san: string;
	readonly uci: string;
	readonly lastMove: readonly [Key, Key] | null;
	readonly check: boolean;
	/** The side that played this move. */
	readonly side: Side;
	/** Full-move number of this move. */
	readonly moveNumber: number;
	readonly mainline: boolean;
	/** The move where the solver's line went wrong. */
	readonly wrong: boolean;
}

export class AnalysisTree {
	private nextId = 0;
	readonly root: TreeNode;
	/** The solution's nodes, root first. */
	readonly main: TreeNode[] = [];

	constructor(prepared: PreparedPuzzle) {
		this.root = this.node(null, prepared.startFen, '', '', [...prepared.setup.lastMove] as [Key, Key], prepared.setup.check, prepared.setup.side, 0, true, false);
		this.main.push(this.root);
		let parent = this.root;
		const chess = new Chess(prepared.startFen);
		for (const ply of prepared.line) {
			const number = chess.moveNumber();
			chess.move({ from: ply.uci.slice(0, 2), to: ply.uci.slice(2, 4), promotion: ply.uci[4] });
			const child = this.node(parent, ply.fen, ply.san, ply.uci, [...ply.lastMove] as [Key, Key], ply.check, ply.side, number, true, false);
			parent.children.push(child);
			this.main.push(child);
			parent = child;
		}
	}

	/** Adds the solver's own move where the line went wrong, or their other mating move. */
	addAttempt(verdict: Verdict, entered: readonly { uci: string }[]): TreeNode | null {
		const index = verdict.alternativeMate ? verdict.playedSan.length - 1 : verdict.failedAt;
		if (index === null) return null;
		const move = entered[index];
		const parent = this.main[index * 2];
		if (!move || !parent) return null;
		const added = this.play(parent, move.uci, !verdict.alternativeMate);
		return added;
	}

	/** Plays a move from a node: an existing child if it is the same move, else a new variation. */
	play(parent: TreeNode, uci: string, wrong = false): TreeNode | null {
		const existing = parent.children.find((child) => child.uci === uci);
		if (existing) return existing;

		const chess = new Chess(parent.fen);
		const number = chess.moveNumber();
		const side: Side = chess.turn() === 'w' ? 'white' : 'black';
		let move;
		try {
			move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
		} catch {
			return null;
		}
		const child = this.node(
			parent,
			chess.fen(),
			move.san,
			move.from + move.to + (move.promotion ?? ''),
			[move.from as Key, move.to as Key],
			chess.inCheck(),
			side,
			number,
			false,
			wrong,
		);
		parent.children.push(child);
		return child;
	}

	/** The end of the line through this node: follow first children. */
	lineEnd(node: TreeNode): TreeNode {
		let current = node;
		while (current.children.length) current = current.children[0];
		return current;
	}

	private node(
		parent: TreeNode | null,
		fen: string,
		san: string,
		uci: string,
		lastMove: [Key, Key] | null,
		check: boolean,
		side: Side,
		moveNumber: number,
		mainline: boolean,
		wrong: boolean,
	): TreeNode {
		return { id: this.nextId++, parent, children: [], fen, san, uci, lastMove, check, side, moveNumber, mainline, wrong };
	}
}

export type LineToken =
	| { readonly kind: 'move'; readonly node: TreeNode; readonly label: string }
	| { readonly kind: 'open' }
	| { readonly kind: 'close' };

/** A variation as text tokens, Lichess style: "25… Qh8 26. Kh1 (26. Kg1 Qe1#) Qxh7#". */
export function variationTokens(start: TreeNode): LineToken[] {
	const out: LineToken[] = [];
	emit(start, true, out);
	return out;
}

function emit(start: TreeNode, numbered: boolean, out: LineToken[]): void {
	let node: TreeNode | undefined = start;
	let needNumber = numbered;
	while (node) {
		out.push({ kind: 'move', node, label: label(node, needNumber) });
		needNumber = false;
		const parent: TreeNode | null = node.parent;
		if (parent && parent.children[0] === node && parent.children.length > 1 && !parent.mainline) {
			for (const sibling of parent.children.slice(1)) {
				out.push({ kind: 'open' });
				emit(sibling, true, out);
				out.push({ kind: 'close' });
			}
			needNumber = true;
		}
		node = node.children[0];
		if (node && node.side === 'white') needNumber = true;
	}
}

export function label(node: TreeNode, withNumber: boolean): string {
	if (node.side === 'white') return `${node.moveNumber}. ${node.san}`;
	return withNumber ? `${node.moveNumber}… ${node.san}` : node.san;
}
