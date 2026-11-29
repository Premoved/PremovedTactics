import { Component, computed, input } from '@angular/core';

/** A filled 24px icon from one or more SVG paths (see nav-icons.ts). */
@Component({
	selector: 'app-icon',
	standalone: true,
	template: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
		@for (d of paths(); track $index) {
			<path [attr.d]="d" />
		}
	</svg>`,
	styles: `
		:host {
			display: inline-flex;
			align-items: center;
			justify-content: center;
		}

		svg {
			width: 100%;
			height: 100%;
		}
	`,
})
export class IconComponent {
	readonly path = input.required<string | readonly string[]>();
	readonly paths = computed(() => {
		const value = this.path();
		return typeof value === 'string' ? [value] : value;
	});
}
