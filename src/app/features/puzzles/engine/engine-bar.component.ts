import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model } from '@angular/core';
import { formatScore } from '../../../core/engine/uci';
import { EngineStore } from '../../../core/engine/engine.store';

// PremovedPrep's engine bar, without the tablebase button (Tactics has no server tablebase).
@Component({
	selector: 'app-engine-bar',
	standalone: true,
	templateUrl: './engine-bar.component.html',
	styleUrl: './engine-bar.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EngineBarComponent {
	readonly engine = inject(EngineStore);
	readonly settingsOpen = model(false);
	/** On a phone the on/off switch sits in the bottom bar, so the bar here leaves it out. */
	readonly switchHidden = input(false);

	readonly score = computed(() => {
		const best = this.engine.best();
		const fen = this.engine.searchedFen();
		if (this.engine.terminal() === 'checkmate') return '#';
		return best && fen ? formatScore(best, fen.split(' ')[1] === 'b' ? 'black' : 'white') : '';
	});

	readonly showDepth = computed(() => this.engine.enabled() && this.engine.depth() > 0 && !this.engine.terminal());

	toggleSettings(): void {
		this.settingsOpen.update((open) => !open);
	}
}
