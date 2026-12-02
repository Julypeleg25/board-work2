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
import { type BoardCountEvent, type BoardSnapshotEvent, boardQuerySchema } from '@herd/contract';
import { BoardsActions, nextRequestGeneration } from '../state/boards.actions';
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
import type { ResilienceOptions, SavedBoardsStorage } from './herd-streams.types';

/*
 * The effects as plain streams: each turns store state into socket operations and socket events into actions.
 * They hold their subscriptions for as long as the returned observable is subscribed.
 */

/**
 * A server stream that comes back: after an error or a completion it is opened again with a capped backoff,
 * propagating terminal errors to the operation owner. graphql-ws stops retrying on fatal close codes and
 * GraphQL errors, so a stream that is not reopened here would stay dead for the life of the board.
 */
export const withSubscriptionRecovery = <Value>(
  open: () => Observable<Value>,
  {
    baseDelayMs = NETWORK_RETRY_BASE_MS,
    maxDelayMs = MAX_RETRY_DELAY_MS,
    random = Math.random,
  }: ResilienceOptions = {},
): Observable<Value> => {
  // RxJS attempts and repeat counts are one-based.
  const delay = (attempt: number) => timer(getRetryDelayMs(attempt - 1, baseDelayMs, maxDelayMs, random));
  return defer(open).pipe(
    retry({
      resetOnSuccess: true,
      delay: (error, attempt) => (shouldRetryRequest(error) ? delay(attempt) : throwError(() => error)),
    }),
    repeat({ delay: (count) => delay(count) }),
  );
};

/** One board subscription per open board; a board is reopened only when its query queryKey changes. */
export const boardEventActions = (
  requests$: Observable<readonly BoardSubscriptionRequest[]>,
  api: Pick<HerdApi, 'boardEvents'> & Partial<Pick<HerdApi, 'reconnected$'>>,
  resilience: ResilienceOptions = {},
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const boards = new SubscriptionSet<BoardSubscriptionRequest>(
      ({ boardId, query, requestGeneration, queryKey }, isCurrent) => {
        let operationGeneration = 0;
        const startBoardRequest = () => {
          operationGeneration = nextRequestGeneration();
          if (isCurrent()) {
            subscriber.next(
              BoardsActions.boardStreamStarted({
                boardId,
                requestGeneration,
                queryKey,
                operationGeneration,
              }),
            );
          }
        };
        const dispatchBoardEvent = (event: BoardSnapshotEvent) => {
          if (isCurrent()) {
            subscriber.next(
              BoardsActions.boardEventReceived({
                event,
                requestGeneration,
                queryKey,
                operationGeneration,
              }),
            );
          }
        };
        const reopen = api.reconnected$?.pipe(startWith(undefined)) ?? of(undefined);
        const subscription = reopen
          .pipe(
            switchMap(() =>
              withSubscriptionRecovery(() => {
                startBoardRequest();
                return isCurrent() ? api.boardEvents(boardId, query) : EMPTY;
              }, resilience).pipe(
                catchError(() => {
                  if (isCurrent()) {
                    subscriber.next(
                      BoardsActions.boardStreamFailed({
                        boardId,
                        requestGeneration,
                        queryKey,
                        operationGeneration,
                        message:
                          'This board could not be loaded. Check the query and your access, then reopen it.',
                      }),
                    );
                  }
                  return EMPTY;
                }),
              ),
            ),
          )
          .subscribe(dispatchBoardEvent);
        // Reconnect replaces the operation before graphql-ws replays it; old callbacks stay unsubscribed.
        return () => {
          subscription.unsubscribe();
        };
      },
    );
    const requests = requests$.subscribe((list) => boards.sync(list));
    return () => {
      requests.unsubscribe();
      boards.dispose();
    };
  });
};

/** One count stream per closed board; reopened only when the closed board's count query changes. */
export const countEventActions = (
  requests$: Observable<readonly CountSubscriptionRequest[]>,
  api: Pick<HerdApi, 'boardCount'> & Partial<Pick<HerdApi, 'reconnected$'>>,
  resilience: ResilienceOptions = {},
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const counts = new SubscriptionSet<CountSubscriptionRequest>(
      ({ boardId, query, requestGeneration, queryKey }, isCurrent) => {
        let operationGeneration = 0;
        const startCountRequest = () => {
          operationGeneration = nextRequestGeneration();
          if (isCurrent()) {
            subscriber.next(
              SavedBoardsActions.countStreamStarted({
                boardId,
                requestGeneration,
                queryKey,
                operationGeneration,
              }),
            );
          }
        };
        const dispatchCountEvent = (event: BoardCountEvent) => {
          if (isCurrent()) {
            subscriber.next(
              SavedBoardsActions.countEventReceived({
                event,
                requestGeneration,
                queryKey,
                operationGeneration,
              }),
            );
          }
        };
        const reopen = api.reconnected$?.pipe(startWith(undefined)) ?? of(undefined);
        const subscription = reopen
          .pipe(
            switchMap(() =>
              withSubscriptionRecovery(() => {
                startCountRequest();
                return isCurrent() ? api.boardCount(boardId, query) : EMPTY;
              }, resilience).pipe(
                catchError(() => {
                  if (isCurrent()) {
                    subscriber.next(
                      SavedBoardsActions.countStreamFailed({
                        boardId,
                        requestGeneration,
                        queryKey,
                        operationGeneration,
                        message:
                          'This count could not be loaded. Reopen the board to check its query and your access.',
                      }),
                    );
                  }
                  return EMPTY;
                }),
              ),
            ),
          )
          .subscribe(dispatchCountEvent);
        return () => {
          subscription.unsubscribe();
        };
      },
    );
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
  open: z.boolean().optional().default(false),
  acknowledgedTotal: z
    .number()
    .refine((value) => Number.isInteger(value) && value >= 0)
    .optional(),
});

/** localStorage-backed storage; unreadable or malformed content counts as "nothing saved". */
export const localSavedBoardsStorage = (
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  logClientFailure: ClientFailureLogger = logClientFailureToConsole,
): SavedBoardsStorage => {
  // A missing localStorage throws inside the try blocks, like an unreadable or full one.
  return {
    load: () => {
      try {
        const parsed = JSON.parse((storage ?? globalThis.localStorage).getItem(SAVED_BOARDS_KEY) ?? '[]');
        if (!Array.isArray(parsed)) {
          logClientFailure('storage_read_failed');
          return [];
        }
        return parsed.flatMap((entry) => {
          const board = persistedBoardSchema.safeParse(entry);
          if (!board.success) {
            logClientFailure('storage_read_failed');
          }
          return board.success ? [board.data] : [];
        });
      } catch {
        logClientFailure('storage_read_failed');
        return [];
      }
    },
    save: (boards) => {
      try {
        (storage ?? globalThis.localStorage).setItem(SAVED_BOARDS_KEY, JSON.stringify(boards));
      } catch {
        logClientFailure('storage_write_failed');
      }
    },
  };
};

/** Restores saved boards (closed) once, then writes every change of definitions or acknowledged totals. */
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

/**
 * One live options subscription per open selection query identity, shared by the panels showing it. A reconnect
 * replaces the subscription and a recoverable failure reopens it with backoff, both keeping the options already
 * shown; a permanent error ends it with a failure. The last panel closing releases the subscription and its options.
 */
export const filterOptionsActions = (
  requests$: Observable<readonly FilterOptionsRequest[]>,
  api: Pick<HerdApi, 'boardFilterOptions'> & Partial<Pick<HerdApi, 'reconnected$'>>,
  resilience: ResilienceOptions = {},
): Observable<Action> => {
  return new Observable<Action>((subscriber) => {
    const selections = new SubscriptionSet<FilterOptionsRequest>(
      ({ key, query }, isCurrent) => {
        const dispatchFilterOptionsAction = (action: Action) => {
          if (isCurrent()) subscriber.next(action);
        };
        const reopen = api.reconnected$?.pipe(startWith(undefined)) ?? of(undefined);
        const subscription = reopen
          .pipe(
            switchMap(() =>
              withSubscriptionRecovery(() => {
                dispatchFilterOptionsAction(FilterOptionsActions.requested({ selectionKey: key }));
                return isCurrent() ? api.boardFilterOptions(query) : EMPTY;
              }, resilience).pipe(
                map((options) => FilterOptionsActions.loaded({ selectionKey: key, options })),
                catchError((error) =>
                  of(FilterOptionsActions.failed({ selectionKey: key, reason: messageOf(error) })),
                ),
              ),
            ),
          )
          .subscribe(dispatchFilterOptionsAction);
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

/**
 * The socket's entity-version updates, plus subscriptions and fetches for visible entities.
 * Whenever the subscription reopens after reconnecting, failing or ending, the
 * server has forgotten this socket's subscriptions: sync starts over and cached views become stale.
 */
export const eagleViewActions = (
  requiredEagleViews$: Observable<RequiredEagleViews>,
  cachedEagleViews$: Observable<EagleViewsState>,
  missingEagleViews$: Observable<MissingEagleViewsState>,
  api: Pick<
    HerdApi,
    'entityVersionChanges' | 'fetchEagles' | 'updateEntityVersionSubscriptions' | 'reconnected$' | 'state$'
  >,
  options: ResilienceOptions = {},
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
                    sync.streamClosed();
                    subscriber.next(
                      EagleViewsActions.syncFailed({ message: messageOf(error), at: Date.now() }),
                    );
                  },
                  complete: () => {
                    sync.streamClosed();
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
            }, options).pipe(catchError(() => EMPTY)),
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

/** The socket's connection state, for the UI. */
export const connectionActions = (api: Pick<HerdApi, 'state$'>): Observable<Action> =>
  api.state$.pipe(map((state) => ConnectionActions.stateChanged({ state })));

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
