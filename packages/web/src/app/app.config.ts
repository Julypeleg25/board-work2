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

/**
 * The service endpoint: `/graphql` on the page's own origin (`wss` under HTTPS), which the deployment's reverse
 * proxy and the dev server's proxy route to the service. A `?service=` override is honoured in development only,
 * so a link can never point a production page at another server.
 */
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

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideStore(),
    provideEffects(),
    provideHerdBoard({ url: serviceUrl() }),
    provideState(mapVisibilityFeature),
    provideEffects(mapEffects),
  ],
};
