import {
  DestroyRef,
  type EnvironmentProviders,
  inject,
  InjectionToken,
  makeEnvironmentProviders,
} from '@angular/core';
import { createEffect, provideEffects } from '@ngrx/effects';
import { provideState, Store } from '@ngrx/store';
import { boardsFeature } from '../state/boards.reducer';
import { selectBoardSubscriptionRequests } from '../state/boards.selectors';
import { eagleViewsFeature } from '../eagle-views/eagle-views.state';
import { eagleViewportsFeature, selectRequiredEagleViews } from '../eagle-views/eagle-viewports.state';
import {
  filterOptionsFeature,
  filterOptionsPanelsFeature,
  selectFilterOptionsRequests,
} from '../filter-options/filter-options.state';
import {
  boardEventActions,
  connectionActions,
  countEventActions,
  eagleViewActions,
  filterOptionsActions,
  localSavedBoardsStorage,
  savedBoardsPersistence,
} from '../effects/herd-streams';
import type { SavedBoardsStorage } from '../effects/herd-streams.types';
import {
  savedBoardsFeature,
  selectCountSubscriptionRequests,
  selectPersistedBoards,
} from '../state/saved-boards.state';
import { connectionFeature } from '../connection/connection.state';
import { missingEagleViewsFeature } from '../eagle-views/missing-eagle-views.state';
import { createHerdSocket, type HerdSocket } from '../transport/herd-socket';
import { HerdApi } from '../transport/herd-api';
import { createClientFailureLogger } from '../diagnostics/client-diagnostics';
import type { HerdBoardConfig } from './provide-herd-board.types';
export type { HerdBoardConfig } from './provide-herd-board.types';

export const HERD_BOARD_CONFIG = new InjectionToken<HerdBoardConfig>('HERD_BOARD_CONFIG');
export const HERD_SOCKET = new InjectionToken<HerdSocket>('HERD_SOCKET');
export const HERD_SAVED_BOARDS_STORAGE = new InjectionToken<SavedBoardsStorage>('HERD_SAVED_BOARDS_STORAGE', {
  providedIn: 'root',
  factory: () => localSavedBoardsStorage(),
});

export const herdBoardEffects = {
  boardEvents: createEffect(
    (store = inject(Store), api = inject(HerdApi)) =>
      boardEventActions(store.select(selectBoardSubscriptionRequests), api),
    { functional: true },
  ),
  filterOptions: createEffect(
    (store = inject(Store), api = inject(HerdApi)) =>
      filterOptionsActions(store.select(selectFilterOptionsRequests), api),
    { functional: true },
  ),
  eagleViews: createEffect(
    (store = inject(Store), api = inject(HerdApi)) =>
      eagleViewActions(
        store.select(selectRequiredEagleViews),
        store.select(eagleViewsFeature.selectEagleViewsState),
        store.select(missingEagleViewsFeature.selectMissingEagleViewsState),
        api,
      ),
    { functional: true },
  ),
  boardCounts: createEffect(
    (store = inject(Store), api = inject(HerdApi)) =>
      countEventActions(store.select(selectCountSubscriptionRequests), api),
    { functional: true },
  ),
  savedBoards: createEffect(
    (store = inject(Store), storage = inject(HERD_SAVED_BOARDS_STORAGE)) =>
      savedBoardsPersistence(store.select(selectPersistedBoards), storage),
    { functional: true },
  ),
  connection: createEffect((api = inject(HerdApi)) => connectionActions(api), { functional: true }),
};

/**
 * Everything a herd board app needs: the store features, one socket per injector, and the effects that keep
 * subscriptions and caches in line with the open boards and visible eagles.
 * Requires `provideStore()` and `provideEffects()` at the root.
 */
export function provideHerdBoard(config: HerdBoardConfig): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: HERD_BOARD_CONFIG, useValue: config },
    {
      provide: HERD_SAVED_BOARDS_STORAGE,
      useFactory: () =>
        localSavedBoardsStorage(undefined, createClientFailureLogger(inject(HERD_BOARD_CONFIG).diagnostics)),
    },
    {
      provide: HERD_SOCKET,
      useFactory: () => {
        const config = inject(HERD_BOARD_CONFIG);
        const socket = createHerdSocket(config.url);
        const logClientFailure = createClientFailureLogger(config.diagnostics);
        inject(DestroyRef).onDestroy(() => {
          void socket.dispose().catch(() => logClientFailure('socket_disposal_failed'));
        });
        return socket;
      },
    },
    {
      provide: HerdApi,
      useFactory: () => {
        const api = new HerdApi(inject(HERD_SOCKET));
        inject(DestroyRef).onDestroy(() => api.dispose());
        return api;
      },
    },
    provideState(boardsFeature),
    provideState(savedBoardsFeature),
    provideState(filterOptionsFeature),
    provideState(filterOptionsPanelsFeature),
    provideState(eagleViewsFeature),
    provideState(eagleViewportsFeature),
    provideState(connectionFeature),
    provideState(missingEagleViewsFeature),
    provideEffects(herdBoardEffects),
  ]);
}
