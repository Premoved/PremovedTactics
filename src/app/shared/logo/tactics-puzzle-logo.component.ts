import { Component } from '@angular/core';

// The Puzzles icon: a puzzle piece in the body colour, cut by two Tactics chevrons, whose top knob is the knight's
// head from the Tactics logo; the head and the side knob are in the pieces' colour.
@Component({
	selector: 'app-tactics-puzzle-logo',
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="200 131 664 669" aria-hidden="true">
			<defs>
				<mask id="tactics-puzzle-m" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<polyline
						points="160,414.0 500.0,510 840,414.0"
						fill="none"
						stroke="black"
						stroke-width="26"
						stroke-linejoin="miter"
					/>
					<polyline
						points="160,614.0 500.0,710 840,614.0"
						fill="none"
						stroke="black"
						stroke-width="26"
						stroke-linejoin="miter"
					/>
					<circle cx="312" cy="590.0" r="93.0" fill="black" />
					<rect x="180" y="536.0" width="132" height="108" fill="black" />
				</mask>
			</defs>
			<path
				class="logo-database-levels"
				d="M 230,380 L 630,380 Q 660,380 660,410 L 660,770 Q 660,800 630,800 L 230,800 Q 200,800 200,770 L 200,410 Q 200,380 230,380 Z"
				mask="url(#tactics-puzzle-m)"
			/>
			<path class="logo-all-levels" d="M 686,549.0 L 715.3,549.0 A 80,80 0 1 1 715.3,631.0 L 686,631.0 Z" />
			<path
				class="logo-all-levels"
				transform="translate(-18.5 10.4) scale(0.82)"
				d="M 712,336 L 710,331 L 689,310 L 678,301 L 658,281 L 648,273 L 627,253 L 614,233 L 604,222 L 592,216 L 575,210 L 545,202 L 541,202 L 533,199 L 529,167 L 528,150 L 527,149 L 527,147 L 525,147 L 514,152 L 506,157 L 488,174 L 477,194 L 474,202 L 472,212 L 469,215 L 454,224 L 449,228 L 425,251 L 412,268 L 403,282 L 397,294 L 390,313 L 386,327 L 383,343 L 381,359 L 381,419 L 387,416 L 408,410 L 430,407 L 455,404 L 488,402 L 546,402 L 565,403 L 566,404 L 569,404 L 561,394 L 557,387 L 548,384 L 540,380 L 530,373 L 519,362 L 512,351 L 506,336 L 504,323 L 505,314 L 508,317 L 509,322 L 516,336 L 519,340 L 532,353 L 544,361 L 557,366 L 566,368 L 588,368 L 599,365 L 611,365 L 617,366 L 623,368 L 633,374 L 638,378 L 655,396 L 662,399 L 669,399 L 675,397 L 700,384 L 708,378 L 711,372 L 713,361 L 713,341 Z"
			/>
		</svg>
	`,
	styles: [
		`
			.logo-all-levels {
				fill: var(--logo-base-color);
			}

			.logo-database-levels {
				fill: var(--logo-accent-color);
			}

			:host {
				display: flex;
				align-items: center;
				justify-content: center;
			}

			/* Drawn at the size of the piece icons in PremovedPrep and PremovedDrill */
			:host svg {
				width: 81%;
				height: 81%;
			}
		`,
	],
})
export class TacticsPuzzleLogoComponent {}
