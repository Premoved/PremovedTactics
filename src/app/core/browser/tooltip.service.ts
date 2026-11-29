import { Injectable } from '@angular/core';

const GAP_PX = 8;
const EDGE_PX = 8;
const HOLD_MS = 2500;

/**
 * Every `title` on the site shown as PremovedPrep's tooltip (.app-tooltip) instead of the browser's:
 * on hover and keyboard focus, and, on touch screens, on a long press of a button with no readable text.
 * The title moves to data-tip while it is shown, so the browser's own never appears; Angular may write
 * a new title later, which is picked up on the next hover.
 */
@Injectable({ providedIn: 'root' })
export class TooltipService {
	private node: HTMLDivElement | null = null;
	private anchor: HTMLElement | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;

	init(): void {
		const touch = () => matchMedia('(hover: none)').matches;
		document.addEventListener('mouseover', (event) => {
			if (touch()) return;
			const anchor = this.anchorOf(event.target);
			if (anchor && anchor !== this.anchor) this.show(anchor);
		});
		document.addEventListener('mouseout', (event) => {
			if (!this.anchor) return;
			const to = event.relatedTarget as Node | null;
			if (!to || !this.anchor.contains(to)) this.hide();
		});
		document.addEventListener('focusin', (event) => {
			const anchor = this.anchorOf(event.target);
			if (anchor && (event.target as HTMLElement).matches(':focus-visible')) this.show(anchor);
		});
		document.addEventListener('focusout', () => this.hide());
		document.addEventListener('pointerdown', () => this.hide(), { capture: true, passive: true });
		window.addEventListener('scroll', () => this.hide(), { capture: true, passive: true });

		// Touch: a long press on an icon-only button names it for a moment, as in PremovedPrep.
		document.addEventListener('contextmenu', (event) => {
			if (!touch() || event.defaultPrevented) return;
			const anchor = this.anchorOf(event.target);
			if (!anchor || !anchor.closest('button, [role="button"], a') || !showsNoText(anchor)) return;
			event.preventDefault();
			this.show(anchor);
			this.timer = setTimeout(() => this.hide(), HOLD_MS);
		});
	}

	private anchorOf(target: EventTarget | null): HTMLElement | null {
		const element = target instanceof Element ? target.closest<HTMLElement>('[title], [data-tip]') : null;
		if (!element) return null;
		const title = element.getAttribute('title');
		if (title !== null) {
			element.dataset['tip'] = title;
			element.removeAttribute('title');
			if (!element.hasAttribute('aria-label') && !/[\p{L}\p{N}]/u.test(element.textContent ?? '')) {
				element.setAttribute('aria-label', title);
			}
		}
		return element.dataset['tip']?.trim() ? element : null;
	}

	private show(anchor: HTMLElement): void {
		this.hide();
		const node = document.createElement('div');
		node.className = 'app-tooltip';
		node.textContent = anchor.dataset['tip'] ?? '';
		document.body.appendChild(node);

		// .app-tooltip is drawn by its centre-bottom point (translate(-50%, -100%)), as in PremovedPrep.
		const target = anchor.getBoundingClientRect();
		const own = node.getBoundingClientRect();
		const centre = clamp(target.left + target.width / 2, EDGE_PX + own.width / 2, innerWidth - EDGE_PX - own.width / 2);
		node.style.left = `${centre}px`;
		if (target.top - GAP_PX - own.height >= EDGE_PX) {
			node.style.top = `${target.top - GAP_PX}px`;
		} else {
			node.style.top = `${target.bottom + GAP_PX}px`;
			node.style.transform = 'translate(-50%, 0)';
		}
		this.node = node;
		this.anchor = anchor;
	}

	private hide(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		this.node?.remove();
		this.node = null;
		this.anchor = null;
	}
}

function showsNoText(element: HTMLElement): boolean {
	return !/[\p{L}\p{N}]/u.test(element.innerText);
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(value, Math.max(min, max)));
}
