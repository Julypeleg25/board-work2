import { toEagleViewData } from '../eagle-views/eagle-view-data.utils';
import type { EagleEntitiesFetch } from './herd-api.types';
import { defer, distinctUntilChanged, finalize, map, Observable, Subscription } from 'rxjs';
import type {
  BoardCountEvent,
  BoardCountQuery,
  BoardQuery,
  BoardResultEvent,
  EagleEntity,
  EntityVersionChange,
  EntityVersionSubscriptionResponse,
  EntityVersionSubscriptionRequest,
  FilterOptions,
  FilterOptionsQuery,
} from '@herd/contract';
import type { EagleView } from '../eagle-views/eagle-views.constants';
import type {
  EagleViewChange,
  EagleViewRef,
  EntityVersionViewSubscriptionRequest,
} from '../models/eagle-views';
import type { FetchedViews } from '../eagle-views/eagle-version-subscriptions.types';
import { isDefiniteWatchRejection } from '../subscriptions/retry-policy';
import { type ConnectionState, HerdGraphQLError, type HerdSocket, type Variables } from './herd-socket';

export const BOARD_SUBSCRIPTION = `subscription Board($boardId: ID!, $query: BoardQueryInput!) {
  board(boardId: $boardId, query: $query) { kind boardId result }
}`;

export const BOARD_COUNT_SUBSCRIPTION = `subscription BoardCount($boardId: ID!, $query: BoardCountQueryInput!) {
  boardCount(boardId: $boardId, query: $query) { kind boardId total }
}`;

export const BOARD_FILTER_OPTIONS_SUBSCRIPTION = `subscription BoardFilterOptions($query: FilterOptionsQueryInput!) {
  boardFilterOptions(query: $query)
}`;

export const ENTITY_VERSION_CHANGES_SUBSCRIPTION = `subscription EntityVersionChanges { entityVersionChanges { id version } }`;

export const EAGLES_QUERY = `query Eagles($ids: [ID!]!) {
 eaglesByIds(ids: $ids) { id version updatedAt pelt connectedPlans moose mooseEssence otterName fox owl boar badgers reducedEntity priorityFields mooseLocation }
}`;

export const UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION = `mutation UpdateEntityVersionSubscriptions(
    $entitiesToWatch: [EntityVersionSubscriptionInput!]
    $entityIdsToUnwatch: [ID!]
  ) {
    updateEntityVersionSubscriptions(
      entitiesToWatch: $entitiesToWatch
      entityIdsToUnwatch: $entityIdsToUnwatch
    ) {
      subscribedEntityCount
    }
  }`;

/** Concurrent eaglesByIds requests across all renderer consumers; further requests wait in a bounded queue. */
const ENTITY_REQUEST_CONCURRENCY = 4;
const MAX_QUEUED_ENTITY_REQUESTS = 128;
const MAX_ENTITY_REQUEST_QUEUE_WAIT_MS = 10_000;

/**
 * Typed herd operations over one socket. Board, count and filter-options operations send their selection inline;
 * the service shares equal selections, so nothing is registered or released here.
 */
export class HerdApi {
  private disposed = false;
  private readonly abort = new AbortController();
  /** Staged additions receive early pushes; acknowledged coverage belongs to the synchronizer. */
  private readonly eagleViewsReceivingChanges = new Map<string, Set<EagleView>>();
  private entityChangesStreamOpen = false;
  private eagleWatchAbort = new AbortController();
  /** The in-flight request of each eagle; a version change or session reset removes its entry. */
  private readonly pendingEagleFetches = new Map<string, Promise<EagleEntitiesFetch>>();
  private runningEntityRequests = 0;
  private readonly queuedEntityRequests = new Set<() => void>();
  private connectionGeneration = 0;
  private connectionAbort = new AbortController();
  private readonly connectionStates: Subscription;

  constructor(private readonly socket: HerdSocket) {
    this.connectionStates = socket.state$.pipe(distinctUntilChanged()).subscribe((state) => {
      if (state !== 'connected') this.clearConnectionState();
    });
  }

  /** Unknown mutation acknowledgements require a fresh socket, including its board streams. */
  restartConnection(): void {
    if (!this.disposed) {
      this.socket.restart();
    }
  }

  private clearConnectionState(): void {
    this.connectionGeneration += 1;
    const previousConnectionAbort = this.connectionAbort;
    this.connectionAbort = new AbortController();
    // Invalidate connection-owned work on loss, before graphql-ws can replay it on another socket.
    previousConnectionAbort.abort();
    this.entityChangesStreamOpen = false;
    this.clearEagleWatchState();
  }

  dispose(): void {
    this.disposed = true;
    this.connectionGeneration += 1;
    this.connectionStates.unsubscribe();
    this.clearEagleWatchState();
    this.abort.abort();
  }

  get reconnected$(): Observable<void> {
    return this.socket.reconnected$;
  }

  get state$(): Observable<ConnectionState> {
    return this.socket.state$;
  }

  boardEvents(boardId: string, query: BoardQuery): Observable<BoardResultEvent> {
    return this.subscribeUntilDisposed<BoardResultEvent>(
      BOARD_SUBSCRIPTION,
      { boardId, query },
      'board',
    ).pipe(map((event) => checkBoardIdentity(event, boardId)));
  }

  /** A closed board's exact total: a count event on subscribe and whenever it changes. */
  boardCount(boardId: string, query: BoardCountQuery): Observable<BoardCountEvent> {
    return this.subscribeUntilDisposed<BoardCountEvent>(
      BOARD_COUNT_SUBSCRIPTION,
      { boardId, query },
      'boardCount',
    ).pipe(map((event) => checkBoardIdentity(event, boardId)));
  }

  /** A selection's complete filter options: on subscribe and whenever they change. */
  boardFilterOptions(query: FilterOptionsQuery): Observable<FilterOptions> {
    // Only the selection query is sent, never other board fields a caller's object may carry.
    return this.subscribeUntilDisposed<FilterOptions>(
      BOARD_FILTER_OPTIONS_SUBSCRIPTION,
      { query: { herdEnvironment: query.herdEnvironment, selection: query.selection } },
      'boardFilterOptions',
    );
  }

  /** A stream on this socket that ends with ABORTED when the API is disposed. */
  private subscribeUntilDisposed<Value>(
    document: string,
    variables: Variables,
    field: string,
  ): Observable<Value> {
    return new Observable<Value>((subscriber) => {
      const endOnDispose = () => subscriber.error(new HerdGraphQLError('API disposed', ['ABORTED']));
      if (this.disposed) {
        endOnDispose();
        return;
      }
      this.abort.signal.addEventListener('abort', endOnDispose, { once: true });
      const stream = this.socket.subscribe<Value>(document, variables, field).subscribe(subscriber);
      return () => {
        this.abort.signal.removeEventListener('abort', endOnDispose);
        stream.unsubscribe();
      };
    });
  }

  entityVersionChanges(): Observable<EagleViewChange[]> {
    return defer(() => {
      if (this.entityChangesStreamOpen) {
        throw new HerdGraphQLError('An entity changes stream is already active on this socket', [
          'ENTITY_VERSION_CHANGES_STREAM_ALREADY_ACTIVE',
        ]);
      }
      this.entityChangesStreamOpen = true;
      const session = this.eagleWatchAbort;
      return this.socket
        .subscribe<EntityVersionChange[]>(ENTITY_VERSION_CHANGES_SUBSCRIPTION, {}, 'entityVersionChanges')
        .pipe(
          map((entityVersions) => {
            if (session !== this.eagleWatchAbort) return [];
            const changes: EagleViewChange[] = [];
            for (const { id: eagleId, version } of entityVersions) {
              this.pendingEagleFetches.delete(eagleId);
              for (const view of this.eagleViewsReceivingChanges.get(eagleId) ?? []) {
                changes.push({ eagleId, view, version });
              }
            }
            return changes;
          }),
          finalize(() => {
            if (session === this.eagleWatchAbort) {
              this.entityChangesStreamOpen = false;
              this.clearEagleWatchState();
            }
          }),
        );
    });
  }

  private clearEagleWatchState(): void {
    const previousSession = this.eagleWatchAbort;
    this.eagleWatchAbort = new AbortController();
    previousSession.abort();
    this.eagleViewsReceivingChanges.clear();
    this.pendingEagleFetches.clear();
  }

  /**
   * Fetches one renderer view of these eagles. Eagles already being fetched share that request; the others are
   * fetched by one new request. `onEagleViewsFetched` receives each request's eagles as soon as it settles.
   */
  fetchEagles(
    view: EagleView,
    eagleIds: readonly string[],
    onEagleViewsFetched: (fetchedEagleIds: readonly string[], fetched: FetchedViews) => void,
  ): void {
    const eagleIdsByFetch = new Map<Promise<EagleEntitiesFetch>, string[]>();
    const unrequestedEagleIds: string[] = [];
    for (const eagleId of new Set(eagleIds)) {
      const pendingFetch = this.pendingEagleFetches.get(eagleId);
      if (!pendingFetch) {
        unrequestedEagleIds.push(eagleId);
        continue;
      }
      const sharedEagleIds = eagleIdsByFetch.get(pendingFetch);
      if (sharedEagleIds) sharedEagleIds.push(eagleId);
      else eagleIdsByFetch.set(pendingFetch, [eagleId]);
    }
    if (unrequestedEagleIds.length) {
      eagleIdsByFetch.set(this.startEagleEntitiesFetch(unrequestedEagleIds), unrequestedEagleIds);
    }
    for (const [fetch, fetchedEagleIds] of eagleIdsByFetch) {
      fetch.then(
        ({ entitiesById, currentEagleIds }) => {
          const fetched: FetchedViews = { views: [], failedIds: [] };
          for (const eagleId of fetchedEagleIds) {
            const entity = entitiesById.get(eagleId);
            // An invalidated result is retried, never reported as missing.
            if (!currentEagleIds.has(eagleId)) fetched.failedIds.push(eagleId);
            else if (entity) fetched.views.push(toEagleViewData(view, entity));
          }
          onEagleViewsFetched(fetchedEagleIds, fetched);
        },
        (error) =>
          onEagleViewsFetched(fetchedEagleIds, {
            views: [],
            failedIds: fetchedEagleIds,
            error: isCancelledRequest(error) ? undefined : error,
          }),
      );
    }
  }

  /** Registers the request for its eagles; on settling it releases only entries that still belong to it. */
  private startEagleEntitiesFetch(eagleIds: readonly string[]): Promise<EagleEntitiesFetch> {
    const releaseCurrentEagleIds = (): Set<string> => {
      const currentEagleIds = new Set<string>();
      for (const eagleId of eagleIds) {
        if (this.pendingEagleFetches.get(eagleId) !== fetch) continue;
        this.pendingEagleFetches.delete(eagleId);
        currentEagleIds.add(eagleId);
      }
      return currentEagleIds;
    };
    const fetch: Promise<EagleEntitiesFetch> = this.requestEagleEntities(eagleIds).then(
      (entitiesById) => ({ entitiesById, currentEagleIds: releaseCurrentEagleIds() }),
      (error) => {
        releaseCurrentEagleIds();
        throw error;
      },
    );
    for (const eagleId of eagleIds) this.pendingEagleFetches.set(eagleId, fetch);
    return fetch;
  }

  /** Runs the request when a concurrency slot is free; otherwise it waits in the bounded queue. */
  private requestEagleEntities(eagleIds: readonly string[]): Promise<ReadonlyMap<string, EagleEntity>> {
    const signal = AbortSignal.any([
      this.abort.signal,
      this.connectionAbort.signal,
      this.eagleWatchAbort.signal,
    ]);
    if (signal.aborted) {
      return Promise.reject(new HerdGraphQLError('entity fetch cancelled', ['ABORTED']));
    }
    if (this.runningEntityRequests < ENTITY_REQUEST_CONCURRENCY) {
      return this.runEagleEntitiesRequest(eagleIds, signal);
    }
    if (this.queuedEntityRequests.size >= MAX_QUEUED_ENTITY_REQUESTS) {
      return Promise.reject(new HerdGraphQLError('client entity request queue full', ['CLIENT_BUSY']));
    }
    return new Promise((resolve, reject) => {
      const leaveQueue = () => {
        this.queuedEntityRequests.delete(start);
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };
      const start = () => {
        leaveQueue();
        this.runEagleEntitiesRequest(eagleIds, signal).then(resolve, reject);
      };
      const onAbort = () => {
        leaveQueue();
        reject(new HerdGraphQLError('entity fetch cancelled', ['ABORTED']));
      };
      const timer = setTimeout(() => {
        leaveQueue();
        reject(new HerdGraphQLError('client entity request queue expired', ['CLIENT_BUSY']));
      }, MAX_ENTITY_REQUEST_QUEUE_WAIT_MS);
      this.queuedEntityRequests.add(start);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async runEagleEntitiesRequest(
    eagleIds: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, EagleEntity>> {
    this.runningEntityRequests += 1;
    try {
      const entities = await this.socket.execute<EagleEntity[]>(
        EAGLES_QUERY,
        { ids: eagleIds },
        'eaglesByIds',
        signal,
      );
      const requestedEagleIds = new Set(eagleIds);
      const entitiesById = new Map<string, EagleEntity>();
      for (const entity of entities) {
        if (!requestedEagleIds.has(entity.id) || entitiesById.has(entity.id)) {
          throw new HerdGraphQLError('invalid entity response identity', ['INCOMPATIBLE_SCHEMA']);
        }
        entitiesById.set(entity.id, entity);
      }
      return entitiesById;
    } finally {
      this.runningEntityRequests -= 1;
      this.queuedEntityRequests.values().next().value?.();
    }
  }

  /** A socket owns one subscription per entity, regardless of how many renderers use it. The caller sends one at a time. */
  async updateEntityVersionSubscriptions(
    viewsToWatch: readonly EntityVersionViewSubscriptionRequest[],
    viewsToUnwatch: readonly EagleViewRef[],
    signal?: AbortSignal,
  ): Promise<number> {
    const session = this.eagleWatchAbort;
    if (this.disposed || signal?.aborted) {
      throw new HerdGraphQLError('entity subscription update cancelled', ['ABORTED']);
    }
    const connectionGeneration = this.connectionGeneration;
    const affectedEntityIds = new Set<string>();
    for (const viewRef of viewsToWatch) affectedEntityIds.add(viewRef.eagleId);
    for (const viewRef of viewsToUnwatch) affectedEntityIds.add(viewRef.eagleId);
    const previousEagleViews = new Map<string, Set<EagleView> | undefined>();
    for (const eagleId of affectedEntityIds) {
      const views = this.eagleViewsReceivingChanges.get(eagleId);
      previousEagleViews.set(eagleId, views ? new Set(views) : undefined);
    }
    for (const viewRef of viewsToUnwatch) {
      const views = this.eagleViewsReceivingChanges.get(viewRef.eagleId);
      views?.delete(viewRef.view);
      if (views?.size === 0) {
        this.eagleViewsReceivingChanges.delete(viewRef.eagleId);
      }
    }
    for (const viewRef of viewsToWatch) {
      let views = this.eagleViewsReceivingChanges.get(viewRef.eagleId);
      if (!views) {
        this.eagleViewsReceivingChanges.set(viewRef.eagleId, (views = new Set()));
      }
      views.add(viewRef.view);
    }
    const entitiesToWatchById = new Map<string, EntityVersionSubscriptionRequest>();
    const entityIdsToUnwatch: string[] = [];
    for (const viewRef of viewsToWatch) {
      if (!previousEagleViews.get(viewRef.eagleId)?.size) {
        entitiesToWatchById.set(viewRef.eagleId, { id: viewRef.eagleId, version: viewRef.version });
      }
    }
    for (const eagleId of affectedEntityIds) {
      if (previousEagleViews.get(eagleId)?.size && !this.eagleViewsReceivingChanges.has(eagleId)) {
        entityIdsToUnwatch.push(eagleId);
      }
    }
    if (entitiesToWatchById.size === 0 && entityIdsToUnwatch.length === 0) {
      return this.eagleViewsReceivingChanges.size;
    }
    try {
      const { subscribedEntityCount } = await this.socket.execute<EntityVersionSubscriptionResponse>(
        UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
        {
          entitiesToWatch: [...entitiesToWatchById.values()],
          entityIdsToUnwatch,
        },
        'updateEntityVersionSubscriptions',
        AbortSignal.any([
          this.abort.signal,
          this.connectionAbort.signal,
          session.signal,
          ...(signal ? [signal] : []),
        ]),
      );
      if (session !== this.eagleWatchAbort) {
        throw new HerdGraphQLError('entity subscription connection replaced', ['ABORTED']);
      }
      if (subscribedEntityCount !== this.eagleViewsReceivingChanges.size) {
        throw new HerdGraphQLError('entity watch acknowledgement disagrees with socket ownership', [
          'INCOMPATIBLE_SCHEMA',
        ]);
      }
      // An unwatched eagle receives no invalidating pushes, so its in-flight result can no longer be trusted.
      for (const eagleId of entityIdsToUnwatch) this.pendingEagleFetches.delete(eagleId);
      return subscribedEntityCount;
    } catch (error) {
      // Reconnect/dispose clears ownership. An old request must never restore it.
      if (isDefiniteWatchRejection(error)) {
        if (session === this.eagleWatchAbort) {
          for (const [id, views] of previousEagleViews) {
            if (views) {
              this.eagleViewsReceivingChanges.set(id, views);
            } else {
              this.eagleViewsReceivingChanges.delete(id);
            }
          }
        }
      } else if (connectionGeneration === this.connectionGeneration) {
        // Even closing/reopening the stream on a surviving socket cannot roll back a sent mutation.
        this.restartConnection();
      }
      throw error;
    }
  }
}

const isCancelledRequest = (error: unknown): boolean =>
  error instanceof HerdGraphQLError && error.codes.includes('ABORTED');

/** A board stream must answer for the board it was opened for. */
const checkBoardIdentity = <Event extends { readonly boardId: string }>(
  event: Event,
  boardId: string,
): Event => {
  if (event.boardId !== boardId) {
    throw new HerdGraphQLError('invalid_response', ['INCOMPATIBLE_SCHEMA']);
  }
  return event;
};
