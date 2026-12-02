import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import { ThemeService } from './core/services/theme.service';
import { PreferencesStore } from './core/services/preferences.store';
import { MoveSoundService } from './core/sound/move-sound.service';
import { TooltipService } from './core/browser/tooltip.service';
import { OfflineStore } from './core/offline/offline.store';

export const appConfig: ApplicationConfig = {
	providers: [
		provideBrowserGlobalErrorListeners(),
		provideRouter(routes, withComponentInputBinding()),
		provideAppInitializer(() => {
			inject(ThemeService).init();
			inject(TooltipService).init();
			const prefs = inject(PreferencesStore);
			prefs.init();
			const sounds = inject(MoveSoundService);
			void sounds.load();
			sounds.primeOnFirstGesture(() => prefs.sound());
			inject(OfflineStore).init();
		}),
	],
};
