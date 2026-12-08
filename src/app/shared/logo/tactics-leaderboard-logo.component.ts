import { Component } from '@angular/core';

// The Leaderboard icon: a medal on two crossed straps in the pieces' colour; the disc is a ring in the body
// colour with the knight's head from the Tactics logo in the middle, in the pieces' colour.
@Component({
	selector: 'app-tactics-leaderboard-logo',
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="250 100 500 750" aria-hidden="true">
			<defs>
				<mask id="tactics-leaderboard-s" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<path
						d="M 300,100 L 420,100 L 520,324 L 400,324 Z"
						fill="black"
						stroke="black"
						stroke-width="52"
						stroke-linejoin="round"
					/>
				</mask>
			</defs>
			<path class="logo-all-levels" d="M 700,100 L 580,100 L 480,324 L 600,324 Z" mask="url(#tactics-leaderboard-s)" />
			<path class="logo-all-levels" d="M 300,100 L 420,100 L 520,324 L 400,324 Z" />
			<defs>
				<mask id="tactics-leaderboard-m" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<path
						transform="translate(160.9 414.5) scale(0.62)"
						d="M 712,336 L 710,331 L 689,310 L 678,301 L 658,281 L 648,273 L 627,253 L 614,233 L 604,222 L 592,216 L 575,210 L 545,202 L 541,202 L 533,199 L 529,167 L 528,150 L 527,149 L 527,147 L 525,147 L 514,152 L 506,157 L 488,174 L 477,194 L 474,202 L 472,212 L 469,215 L 454,224 L 449,228 L 425,251 L 412,268 L 403,282 L 397,294 L 390,313 L 386,327 L 383,343 L 381,359 L 381,419 L 387,416 L 408,410 L 430,407 L 455,404 L 488,402 L 546,402 L 565,403 L 566,404 L 569,404 L 561,394 L 557,387 L 548,384 L 540,380 L 530,373 L 519,362 L 512,351 L 506,336 L 504,323 L 505,314 L 508,317 L 509,322 L 516,336 L 519,340 L 532,353 L 544,361 L 557,366 L 566,368 L 588,368 L 599,365 L 611,365 L 617,366 L 623,368 L 633,374 L 638,378 L 655,396 L 662,399 L 669,399 L 675,397 L 700,384 L 708,378 L 711,372 L 713,361 L 713,341 Z"
						fill="black"
						stroke="black"
						stroke-width="84"
						stroke-linejoin="round"
					/>
					<circle cx="500" cy="600" r="195" fill="none" stroke="black" stroke-width="26" />
				</mask>
			</defs>
			<g class="logo-database-levels" mask="url(#tactics-leaderboard-m)">
				<circle cx="500" cy="600" r="250" />
			</g>
			<g class="logo-all-levels">
				<path
					transform="translate(160.9 414.5) scale(0.62)"
					d="M 712,336 L 710,331 L 689,310 L 678,301 L 658,281 L 648,273 L 627,253 L 614,233 L 604,222 L 592,216 L 575,210 L 545,202 L 541,202 L 533,199 L 529,167 L 528,150 L 527,149 L 527,147 L 525,147 L 514,152 L 506,157 L 488,174 L 477,194 L 474,202 L 472,212 L 469,215 L 454,224 L 449,228 L 425,251 L 412,268 L 403,282 L 397,294 L 390,313 L 386,327 L 383,343 L 381,359 L 381,419 L 387,416 L 408,410 L 430,407 L 455,404 L 488,402 L 546,402 L 565,403 L 566,404 L 569,404 L 561,394 L 557,387 L 548,384 L 540,380 L 530,373 L 519,362 L 512,351 L 506,336 L 504,323 L 505,314 L 508,317 L 509,322 L 516,336 L 519,340 L 532,353 L 544,361 L 557,366 L 566,368 L 588,368 L 599,365 L 611,365 L 617,366 L 623,368 L 633,374 L 638,378 L 655,396 L 662,399 L 669,399 L 675,397 L 700,384 L 708,378 L 711,372 L 713,361 L 713,341 Z"
				/>
			</g>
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
export class TacticsLeaderboardLogoComponent {}
