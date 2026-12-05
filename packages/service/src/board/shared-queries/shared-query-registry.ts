import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  type BoardCountQuery,
  type BoardQuery,
  type BoardResult,
  type FilterOptions,
  type FilterOptionsQuery,
  normalizeBoardFilters,
  stringifyWithSortedKeys,
} from '@herd/contract';
import { formatErrorSummary } from '../../common/error-log.utils';
import { createDatabaseReadCancelledError } from '../../database/database-read.errors';
import type { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { ChangeBatch } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import { IncrementalBoard } from '../incremental/incremental-board';
import { BoardRowSync } from '../row-sync/board-row-sync';
import type { BoardRowChanges } from '../row-sync/board-row-sync.types';
import type { BoardQueryFetcher } from '../query/board-query-fetcher';
import {
  getBoardDependencies,
  getBoardRowsDependencies,
  getCountDependencies,
  getFilterOptionsDependencies,
} from '../query/query-dependencies.utils';
import { ALL_DIRECT_SOURCE_ROWS_KEY } from '../query/selection-keys.constants';
import { QueryChangeNotifier } from './query-change-notifier';
import type { SharedBoardSelections } from './shared-board-selections';
import type { SharedBoardSelection } from './shared-board-selections.types';
import { SharedQuery } from './shared-query';
import type {
  SharedQueryCounts,
  SharedQueryKind,
  SharedQueryRegistryOptions,
  SharedQueryRequest,
} from './shared-query-registry.types';
import type { SharedQueryContext, SharedQueryResultListener } from './shared-query.types';

const logger = new Logger('SharedQueryRegistry');

/** The selection is identified by its hash, so its ID arrays are never serialized again. */
const toQueryKey = (serializedQuery: string): string =>
  createHash('sha256').update(serializedQuery).digest('base64url');

const getSerializedQuery = (query: object, sharedSelection: SharedBoardSelection): string =>
  stringifyWithSortedKeys({ ...query, selection: sharedSelection.selectionHash });

/**
 * One `SharedQuery` per distinct active board, count or filter-options query on this pod. Every subscription to the
 * same query shares one fetch, one result in memory and one set of dependency associations, so memory grows with
 * distinct queries, not with subscriptions. A query exists only while it has subscriptions.
 */
export class SharedQueryRegistry {
  private readonly queryChangeNotifier: QueryChangeNotifier;
  private readonly queriesByKind = {
    board: new Map<string, SharedQuery<BoardResult>>(),
    count: new Map<string, SharedQuery<number>>(),
    filter_options: new Map<string, SharedQuery<FilterOptions>>(),
  };
  /** Boards whose rows are kept by their clients; not counted with the result queries above. */
  private readonly boardRowQueries = new Map<string, SharedQuery<BoardRowChanges>>();
  private readonly boardRowSyncsByQueryKey = new Map<string, BoardRowSync>();
  private readonly sharedQueryContext: SharedQueryContext;

  constructor(
    private readonly boardQueryFetcher: BoardQueryFetcher,
    databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly boardSelections: SharedBoardSelections,
    private readonly shutdownSignal: AbortSignal,
    private readonly options: SharedQueryRegistryOptions = {
      isIncrementalBoardsEnabled: false,
      isIncrementalBoardShadowCheckEnabled: false,
    },
  ) {
    this.queryChangeNotifier = new QueryChangeNotifier();
    this.sharedQueryContext = {
      queryChangeNotifier: this.queryChangeNotifier,
      canFetchQueryResult: () => !shutdownSignal.aborted && databaseChangeMonitor.isChangePollingAvailable(),
      getLastNotifiedWalPosition: () => databaseChangeMonitor.getLastNotifiedWalPosition(),
      logQueryError: (error) => logger.warn(`Shared query error: ${formatErrorSummary(error)}`),
    };
  }

  /** Sends database changes to the shared queries they affect. */
  notifyAffectedQueries(batch: ChangeBatch): void {
    this.queryChangeNotifier.notifyAffectedQueries(batch);
  }

  /** Every active query must fetch again from a snapshot including this position; saved results are kept. */
  invalidateAllQueries(requiredWalPosition: WalPosition): void {
    for (const query of this.getAllQueries()) query.invalidate(requiredWalPosition);
  }

  resumePendingQueries(): void {
    for (const query of this.getAllQueries()) query.resumePendingFetch();
  }

  disposeAllQueries(): void {
    for (const query of this.getAllQueries()) query.dispose();
  }

  getQueryCounts(): Record<SharedQueryKind, SharedQueryCounts> {
    const countQueries = <QueryResult>(
      queries: ReadonlyMap<string, SharedQuery<QueryResult>>,
    ): SharedQueryCounts => {
      let listeners = 0;

      for (const query of queries.values()) listeners += query.resultListenerCount;

      return { queries: queries.size, listeners };
    };

    return {
      board: countQueries(this.queriesByKind.board),
      count: countQueries(this.queriesByKind.count),
      filter_options: countQueries(this.queriesByKind.filter_options),
    };
  }

  /** Subscribes to a board's full result. */
  subscribeToBoardResults(query: BoardQuery, listener: SharedQueryResultListener<BoardResult>): () => void {
    const sharedSelection = this.boardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: BoardQuery = {
      herdEnvironment: query.herdEnvironment,
      selection: sharedSelection.selection,
      filters: normalizeBoardFilters(query.filters),
      groupBy: [...query.groupBy],
      sort: { ...query.sort },
    };

    return this.subscribe(
      this.queriesByKind.board,
      sharedSelection,
      listener,
      getSerializedQuery(normalizedQuery, sharedSelection),
      () => {
        const queryDependencies = getBoardDependencies(normalizedQuery);

        if (!this.options.isIncrementalBoardsEnabled) {
          return {
            queryDependencies,
            fetchQueryResult: (requiredWalPosition, signal) =>
              this.boardQueryFetcher.fetchBoardResult(normalizedQuery, requiredWalPosition, signal),
          };
        }

        const incrementalBoard = new IncrementalBoard(normalizedQuery, this.boardQueryFetcher, {
          isShadowCheckEnabled: this.options.isIncrementalBoardShadowCheckEnabled,
        });

        return {
          queryDependencies,
          fetchQueryResult: (requiredWalPosition, signal) =>
            incrementalBoard.fetchBoardResult(requiredWalPosition, signal),
          onInvalidated: (changes) => incrementalBoard.noteInvalidation(changes),
          hasPendingWork: () => incrementalBoard.hasPendingWork,
          onDisposed: () => incrementalBoard.dispose(),
        };
      },
    );
  }

  /**
   * Subscribes to the changed rows of a board built by the client, and returns the board's row source for the
   * subscriber's snapshot. Grouping and sort do not identify the query: membership does not depend on them.
   */
  subscribeToBoardRows(
    query: BoardCountQuery,
    listener: SharedQueryResultListener<BoardRowChanges>,
  ): { readonly rowSync: BoardRowSync; unsubscribe(): void } {
    const sharedSelection = this.boardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: BoardCountQuery = {
      herdEnvironment: query.herdEnvironment,
      selection: sharedSelection.selection,
      filters: normalizeBoardFilters(query.filters),
    };
    const serializedQuery = getSerializedQuery(normalizedQuery, sharedSelection);
    const queryKey = toQueryKey(serializedQuery);
    const unsubscribe = this.subscribe(this.boardRowQueries, sharedSelection, listener, serializedQuery, () => {
      const rowSync = new BoardRowSync(
        normalizedQuery,
        this.boardQueryFetcher,
        this.sharedQueryContext.getLastNotifiedWalPosition,
        this.shutdownSignal,
      );
      this.boardRowSyncsByQueryKey.set(queryKey, rowSync);

      return {
        queryDependencies: getBoardRowsDependencies(normalizedQuery),
        fetchQueryResult: (requiredWalPosition, signal) => rowSync.fetchChanges(requiredWalPosition, signal),
        onInvalidated: (changes) => rowSync.noteInvalidation(changes),
        hasPendingWork: () => rowSync.hasPendingWork,
        onDisposed: () => {
          if (this.boardRowSyncsByQueryKey.get(queryKey) === rowSync) {
            this.boardRowSyncsByQueryKey.delete(queryKey);
          }
        },
      };
    });

    // The subscription above joined or created the query, so its row source exists.
    return { rowSync: this.boardRowSyncsByQueryKey.get(queryKey)!, unsubscribe };
  }

  /** Subscribes to a closed board's exact total; listeners are notified only when the total changes. */
  subscribeToBoardCount(query: BoardCountQuery, listener: SharedQueryResultListener<number>): () => void {
    const sharedSelection = this.boardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: BoardCountQuery = {
      herdEnvironment: query.herdEnvironment,
      selection: sharedSelection.selection,
      filters: normalizeBoardFilters(query.filters),
    };

    return this.subscribe(
      this.queriesByKind.count,
      sharedSelection,
      listener,
      getSerializedQuery(normalizedQuery, sharedSelection),
      () => ({
        queryDependencies: getCountDependencies(normalizedQuery),
        fetchQueryResult: (requiredWalPosition, signal) =>
          this.boardQueryFetcher.fetchBoardCount(normalizedQuery, requiredWalPosition, signal),
      }),
    );
  }

  /**
   * Subscribes to the options of an open filter panel. Only the herdEnvironment and the selection identify the query, so
   * boards that differ in filters, grouping or sort share it; listeners are notified only when the options change.
   */
  subscribeToFilterOptions(
    query: FilterOptionsQuery,
    listener: SharedQueryResultListener<FilterOptions>,
  ): () => void {
    const sharedSelection = this.boardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: FilterOptionsQuery = {
      herdEnvironment: query.herdEnvironment,
      selection: sharedSelection.selection,
    };

    return this.subscribe(
      this.queriesByKind.filter_options,
      sharedSelection,
      listener,
      getSerializedQuery(normalizedQuery, sharedSelection),
      () => ({
        queryDependencies: getFilterOptionsDependencies(normalizedQuery.selection),
        fetchQueryResult: (requiredWalPosition, signal) =>
          this.boardQueryFetcher.fetchFilterOptions(normalizedQuery, requiredWalPosition, signal),
      }),
    );
  }

  /**
   * Joins the stored query with this key, or creates it; `createRequest` runs only on creation. A stored query already
   * counts toward `sharedSelection` (its key contains the selection hash), so joining it changes no count.
   */
  private subscribe<QueryResult>(
    queries: Map<string, SharedQuery<QueryResult>>,
    sharedSelection: SharedBoardSelection,
    listener: SharedQueryResultListener<QueryResult>,
    serializedQuery: string,
    createRequest: () => SharedQueryRequest<QueryResult>,
  ): () => void {
    const queryKey = toQueryKey(serializedQuery);
    const query =
      queries.get(queryKey) ?? this.createSharedQuery(queries, queryKey, sharedSelection, createRequest);

    return query.addResultListener(listener);
  }

  /**
   * Registers dependency keys and adds the query to its selection until the query is disposed. Everything that can
   * throw runs before the query is added to its selection; the first result listener, which can start a fetch or dispose the query, is
   * added only afterwards.
   */
  private createSharedQuery<QueryResult>(
    queries: Map<string, SharedQuery<QueryResult>>,
    queryKey: string,
    sharedSelection: SharedBoardSelection,
    createRequest: () => SharedQueryRequest<QueryResult>,
  ): SharedQuery<QueryResult> {
    if (this.shutdownSignal.aborted) throw createDatabaseReadCancelledError();
    const request = createRequest();
    // Filter options list otter rows straight from herd.otter, and every otter change is logged with the table-wide
    // key, so filter-options queries also follow it.
    const followsTableWideEvents = request.queryDependencies.isFilterOptionsQuery;
    const getQueryDependencyKeys = (selectionKeys: readonly string[]): readonly string[] =>
      followsTableWideEvents ? [...selectionKeys, ALL_DIRECT_SOURCE_ROWS_KEY] : selectionKeys;
    const query: SharedQuery<QueryResult> = new SharedQuery<QueryResult>(
      {
        queryDependencies: request.queryDependencies,
        onInvalidated: request.onInvalidated,
        hasPendingWork: request.hasPendingWork,
        fetchQueryResult: async (requiredWalPosition, signal) => {
          const fetchResult = await request.fetchQueryResult(requiredWalPosition, signal);
          // Absent keys leave the registered keys, including the table-wide key, in place.
          if (!followsTableWideEvents || !fetchResult.dependencyKeys) return fetchResult;

          return { ...fetchResult, dependencyKeys: getQueryDependencyKeys(fetchResult.dependencyKeys) };
        },
        // Runs once, since disposal is idempotent, and only after `addSelectionQuery` below.
        onDisposed: () => {
          if (queries.get(queryKey) === query) queries.delete(queryKey);

          this.boardSelections.removeSelectionQuery(sharedSelection);
          request.onDisposed?.();
        },
      },
      this.sharedQueryContext,
    );
    this.queryChangeNotifier.registerQuery(
      query,
      getQueryDependencyKeys(sharedSelection.initialDependencyKeys),
    );
    this.boardSelections.addSelectionQuery(sharedSelection);
    queries.set(queryKey, query);

    return query;
  }

  private getAllQueries(): (
    | SharedQuery<BoardResult>
    | SharedQuery<number>
    | SharedQuery<FilterOptions>
    | SharedQuery<BoardRowChanges>
  )[] {
    return [
      ...this.queriesByKind.board.values(),
      ...this.queriesByKind.count.values(),
      ...this.queriesByKind.filter_options.values(),
      ...this.boardRowQueries.values(),
    ];
  }
}
