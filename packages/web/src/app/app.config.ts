import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { createEffect, provideEffects } from '@ngrx/effects';
import { provideState, provideStore, Store } from '@ngrx/store';
import { boardsFeature, provideHerdBoard } from '@herd/client';
import { CharacterType, characterTypeSchema } from '@herd/models';
import { mapVisibilityFeature } from './map/map-visibility.state';
import { newEagleVisibilityActions } from './map/map-streams';

const mapEffects = {
  newEagleVisibility: createEffect(
    (store = inject(Store)) =>
      newEagleVisibilityActions(
        store.select(boardsFeature.selectBoards),
        store.select(mapVisibilityFeature.selectMapVisibilityState),
      ),
    { functional: true },
  ),
};

export function serviceUrl(
  page: Pick<Location, 'protocol' | 'host' | 'search'> = location,
  dev = isDevMode(),
): string {
  const override = dev ? new URLSearchParams(page.search).get('service') : null;
  if (override && /^wss?:\/\//.test(override)) {
    return override;
  }
  return `${page.protocol === 'https:' ? 'wss' : 'ws'}://${page.host}/graphql`;
}

export function characterType(page: Pick<Location, 'search'> = location): CharacterType {
  const parsed = characterTypeSchema.safeParse(new URLSearchParams(page.search).get('characterType'));
  if (!parsed.success) {
    throw new Error(
      `Open the page with ?characterType= set to one of: ${Object.values(CharacterType).join(', ')}`,
    );
  }
  return parsed.data;
}

export const createAppConfig = (): ApplicationConfig => ({
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideStore(),
    provideEffects(),
    provideHerdBoard({ url: serviceUrl(), characterType: characterType() }),
    provideState(mapVisibilityFeature),
    provideEffects(mapEffects),
  ],
});
