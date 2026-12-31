import type { Action } from '@ngrx/store';
import { z } from 'zod';
import {
  auditTime,
  catchError,
  combineLatest,
  defer,
  distinctUntilChanged,
  finalize,
  map,
  EMPTY,
  Observable,
  of,
  repeat,
  retry,
  Subscription,
  startWith,
  switchMap,
  tap,
  timer,
  throwError,
} from 'rxjs';
import { boardQuerySchema, type CharacterType } from '@herd/models';
import { BoardsActions } from '../state/boards.actions';
import type { BoardSubscriptionRequest } from '../state/boards.selectors';
import {
  type CountSubscriptionRequest,
  type PersistedBoard,
  SavedBoardsActions,
} from '../state/saved-boards.state';
import { SubscriptionSet } from '../subscriptions/subscription-set';
import { FilterOptionsActions, type FilterOptionsRequest } from '../filter-options/filter-options.state';
import { EagleViewsActions, type EagleViewsState } from '../eagle-views/eagle-views.state';
import type { RequiredEagleViews } from '../eagle-views/eagle-viewports.state';
import { EagleVersionSubscriptionSync } from '../eagle-views/eagle-version-subscriptions';
import type { MissingEagleViewsState } from '../eagle-views/missing-eagle-views.state';
import { ConnectionActions } from '../connection/connection.state';
import type { HerdApi } from '../transport/herd-api';
import { getRetryDelayMs } from '../subscriptions/retry-delay.utils';
import { shouldRetryRequest } from '../subscriptions/retry-policy';
import { MAX_RETRY_DELAY_MS, NETWORK_RETRY_BASE_MS } from '../subscriptions/retry-defaults';
import { type ClientFailureLogger, logClientFailureToConsole } from '../diagnostics/client-diagnostics';
import type { SavedBoardsStorage } from './herd-streams.types';

const retryDelay = (attempt: number) =>
  timer(getRetryDelayMs(attempt - 1, NETWORK_RETRY_BASE_MS, MAX_RETRY_DELAY_MS));

export const withSubscriptionRecovery = <Value>(open: () => Observable<Value>): Observable<Value> =>
  defer(open).pipe(
    retry({
      resetOnSuccess: true,
      delay: (error, attempt) => (shouldRetryRequest(error) ? retryDelay(attempt) : throwError(() => error)),
    }),
  );

export const boardEventActions = (
  requests$: Observable<readonly BoardSubscriptionRequest[]>,
  api: Pick<HerdApi, 'boardEvents'>,
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const boards = new SubscriptionSet<BoardSubscriptionRequest>(({ boardId, query }) => {
      const subscription = withSubscriptionRecovery(() => {
        subscriber.next(BoardsActions.boardStreamStarted({ boardId }));
        return api.boardEvents(boardId, query);
      })
        .pipe(
          catchError(() => {
            subscriber.next(
              BoardsActions.boardStreamFailed({
                boardId,
                message: 'This board could not be loaded. Check the query and your access, then reopen it.',
              }),
            );
            return EMPTY;
          }),
        )
        .subscribe((event) => subscriber.next(BoardsActions.boardEventReceived({ event })));
      return () => subscription.unsubscribe();
    });
    const requests = requests$.subscribe((list) => boards.sync(list));
    return () => {
      requests.unsubscribe();
      boards.dispose();
    };
  });
};

export const countEventActions = (
  requests$: Observable<readonly CountSubscriptionRequest[]>,
  api: Pick<HerdApi, 'boardCount'>,
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const counts = new SubscriptionSet<CountSubscriptionRequest>(({ boardId, query }) => {
      const subscription = withSubscriptionRecovery(() => {
        subscriber.next(SavedBoardsActions.countStreamStarted({ boardId }));
        return api.boardCount(boardId, query);
      })
        .pipe(
          catchError(() => {
            subscriber.next(
              SavedBoardsActions.countStreamFailed({
                boardId,
                message:
                  'This count could not be loaded. Reopen the board to check its query and your access.',
              }),
            );
            return EMPTY;
          }),
        )
        .subscribe((event) => subscriber.next(SavedBoardsActions.countEventReceived({ event })));
      return () => subscription.unsubscribe();
    });
    const requests = requests$.subscribe((list) => counts.sync(list));
    return () => {
      requests.unsubscribe();
      counts.dispose();
    };
  });
};

const SAVED_BOARDS_KEY = 'herd-board.saved-boards.v1';
const persistedBoardSchema = z.object({
  boardId: z.string().min(1),
  rootLabel: z.string(),
  query: boardQuerySchema,
  acknowledgedTotal: z
    .number()
    .refine((value) => Number.isInteger(value) && value >= 0)
    .optional(),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const withCharacterType = (entry: unknown, characterType: CharacterType): unknown =>
  isRecord(entry) && isRecord(entry.query) && entry.query.characterType === undefined
    ? { ...entry, query: { ...entry.query, characterType } }
    : entry;

export const localSavedBoardsStorage = (
  characterType: CharacterType,
  logClientFailure: ClientFailureLogger = logClientFailureToConsole,
): SavedBoardsStorage => {
  return {
    load: () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(SAVED_BOARDS_KEY) ?? '[]');
        if (!Array.isArray(parsed)) {
          logClientFailure('storage_read_failed');
          return [];
        }
        return parsed.flatMap((entry) => {
          const savedBoard = withCharacterType(entry, characterType);
          if (!persistedBoardSchema.safeParse(savedBoard).success) {
            logClientFailure('storage_read_failed');
            return [];
          }
          return [savedBoard as PersistedBoard];
        });
      } catch {
        logClientFailure('storage_read_failed');
        return [];
      }
    },
    save: (boards) => {
      try {
        localStorage.setItem(SAVED_BOARDS_KEY, JSON.stringify(boards));
      } catch {
        logClientFailure('storage_write_failed');
      }
    },
  };
};

export const savedBoardsPersistence = (
  persisted$: Observable<readonly PersistedBoard[]>,
  storage: SavedBoardsStorage,
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    subscriber.next(SavedBoardsActions.restored({ boards: storage.load() }));
    let last = '';
    const writes = persisted$.subscribe((boards) => {
      const text = JSON.stringify(boards);
      if (text === last) {
        return;
      }
      last = text;
      storage.save(boards);
    });
    return () => writes.unsubscribe();
  });
};

export const filterOptionsActions = (
  requests$: Observable<readonly FilterOptionsRequest[]>,
  api: Pick<HerdApi, 'boardFilterOptions'>,
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const selections = new SubscriptionSet<FilterOptionsRequest>(
      ({ key, query }) => {
        const subscription = withSubscriptionRecovery(() => {
          subscriber.next(FilterOptionsActions.requested({ selectionKey: key }));
          return api.boardFilterOptions(query);
        })
          .pipe(
            map((options) => FilterOptionsActions.loaded({ selectionKey: key, options })),
            catchError((error) =>
              of(FilterOptionsActions.failed({ selectionKey: key, reason: messageOf(error) })),
            ),
          )
          .subscribe((action) => subscriber.next(action));
        return () => subscription.unsubscribe();
      },
      (key) => subscriber.next(FilterOptionsActions.released({ selectionKey: key })),
    );
    const requests = requests$.subscribe((list) => selections.sync(list));
    return () => {
      requests.unsubscribe();
      selections.dispose();
    };
  });
};

export const eagleViewActions = (
  requiredEagleViews$: Observable<RequiredEagleViews>,
  cachedEagleViews$: Observable<EagleViewsState>,
  missingEagleViews$: Observable<MissingEagleViewsState>,
  api: Pick<
    HerdApi,
    'entityVersionChanges' | 'fetchEagles' | 'updateEntityVersionSubscriptions' | 'reconnected$' | 'state$'
  >,
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const sync = new EagleVersionSubscriptionSync(api, (action) => subscriber.next(action));
    subscriber.next(EagleViewsActions.allMarkedStale());
    const subscriptions = new Subscription();
    subscriptions.add(
      api.state$.pipe(distinctUntilChanged()).subscribe((state) => {
        if (state !== 'connected') sync.streamClosed();
      }),
    );
    subscriptions.add(
      api.reconnected$
        .pipe(
          startWith(undefined),
          switchMap(() =>
            withSubscriptionRecovery(() => {
              sync.streamOpened();
              return defer(() => api.entityVersionChanges()).pipe(
                tap({
                  error: (error) => {
                    subscriber.next(
                      EagleViewsActions.syncFailed({ message: messageOf(error), at: Date.now() }),
                    );
                  },
                  complete: () => {
                    subscriber.next(
                      EagleViewsActions.syncFailed({
                        message: 'the server ended the stream',
                        at: Date.now(),
                      }),
                    );
                  },
                }),
                finalize(() => sync.streamClosed()),
              );
            }).pipe(
              repeat({ delay: retryDelay }),
              catchError(() => EMPTY),
            ),
          ),
        )
        .subscribe((changes) => {
          sync.changesReceived(changes);
        }),
    );
    subscriptions.add(
      combineLatest([requiredEagleViews$, cachedEagleViews$, missingEagleViews$])
        .pipe(auditTime(0))
        .subscribe(([requiredEagleViews, cachedEagleViews, missingEagleViews]) =>
          sync.update(requiredEagleViews, cachedEagleViews, missingEagleViews),
        ),
    );
    return () => {
      subscriptions.unsubscribe();
      sync.dispose();
    };
  });
};

export const connectionActions = (api: Pick<HerdApi, 'state$'>): Observable<Action> =>
  api.state$.pipe(map((state) => ConnectionActions.stateChanged({ state })));

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
