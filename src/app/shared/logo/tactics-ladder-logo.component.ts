import { Component } from '@angular/core';

// The Weekly ladder icon: three rising pillars in the pieces' colour, each topped by a step in the body colour cut
// off by a Tactics chevron, and a flag on the highest.
@Component({
	selector: 'app-tactics-ladder-logo',
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="150 -44 752 924" aria-hidden="true">
			<path
				class="logo-all-levels"
				d="M 150,771.2 L 250.0,816 L 350,771.2 L 350,864 Q 350,880 334,880 L 166,880 Q 150,880 150,864 Z M 376,591.2 L 476.0,636 L 576,591.2 L 576,864 Q 576,880 560,880 L 392,880 Q 376,880 376,864 Z M 602,411.2 L 702.0,456 L 802,411.2 L 802,864 Q 802,880 786,880 L 618,880 Q 602,880 602,864 Z M 688.0,274 L 688.0,-30 Q 688.0,-44 702.0,-44 L 716.0,-44 L 902.0,20 L 716.0,90 L 716.0,274 Z"
			/>
			<path
				class="logo-database-levels"
				d="M 150,676 Q 150,660 166,660 L 334,660 Q 350,660 350,676 L 350,745.2 L 250.0,790 L 150,745.2 Z M 376,496 Q 376,480 392,480 L 560,480 Q 576,480 576,496 L 576,565.2 L 476.0,610 L 376,565.2 Z M 602,316 Q 602,300 618,300 L 786,300 Q 802,300 802,316 L 802,385.2 L 702.0,430 L 602,385.2 Z "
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
export class TacticsLadderLogoComponent {}
