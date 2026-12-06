import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  type BoardCountQuery,
  type BoardQuery,
  type BoardResult,
  type FilterOptions,
  type FilterOptionsQuery,
  hasSelectionFields,
  normalizeBoardCountQuery,
  normalizeBoardQuery,
  normalizeSelectionQuery,
} from '@herd/contract';
import { createDatabaseReadCancellationError } from '../../database/database-read.errors';
import type { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { DatabaseChangeNotification } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { BoardQueryFetcher } from '../query/board-query-fetcher';
import type { BoardQueryKind } from '../query/board-query.types';
import {
  getBoardDependencies,
  getCountDependencies,
  getFilterOptionsDependencies,
} from '../query/query-dependencies.utils';
import { ALL_DIRECT_SOURCE_ROWS_KEY } from '../query/selection-keys.constants';
import { getSelectionDependencyKeys } from '../query/selection-keys.utils';
import { QueryChangeNotifier } from './query-change-notifier';
import type { SharedBoardSelections } from './shared-board-selections';
import type { SharedBoardSelection } from './shared-board-selections.types';
import { SharedQuery } from './shared-query';
import type { SharedQueryCounts, SharedQueryDefinition } from './shared-query-registry.types';
import { serializeQuery } from './shared-query-registry.utils';
import type { SharedQueryContext, SharedQueryResultListener } from './shared-query.types';

const logger = new Logger('SharedQueryRegistry');

export class SharedQueryRegistry {
  private readonly queryChangeNotifier: QueryChangeNotifier;
  private readonly queriesByKind = {
    board: new Map<string, SharedQuery<BoardResult>>(),
    count: new Map<string, SharedQuery<number>>(),
    filter_options: new Map<string, SharedQuery<FilterOptions>>(),
  } satisfies Record<BoardQueryKind, unknown>;
  private readonly sharedQueryContext: SharedQueryContext;

  constructor(
    private readonly boardQueryFetcher: BoardQueryFetcher,
    databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly sharedBoardSelections: SharedBoardSelections,
    private readonly shutdownSignal: AbortSignal,
  ) {
    this.queryChangeNotifier = new QueryChangeNotifier();
    this.sharedQueryContext = {
      queryChangeNotifier: this.queryChangeNotifier,
      isQueryFetchAllowed: () => !shutdownSignal.aborted && databaseChangeMonitor.isChangePollingAvailable(),
      getLastNotifiedWalPosition: () => databaseChangeMonitor.getLastNotifiedWalPosition(),
      logQueryError: (error) =>
        logger.warn(
          `Shared query error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        ),
    };
  }

  notifyAffectedQueries(notification: DatabaseChangeNotification): void {
    this.queryChangeNotifier.notifyAffectedQueries(notification);
  }

  invalidateAllQueries(requiredWalPosition: WalPosition): void {
    for (const query of this.getAllQueries()) query.invalidate(requiredWalPosition);
  }

  resumePendingQueryFetches(): void {
    for (const query of this.getAllQueries()) query.resumePendingFetch();
  }

  disposeAllQueries(): void {
    for (const query of this.getAllQueries()) query.dispose();
  }

  getQueryAndListenerCounts(): Record<BoardQueryKind, SharedQueryCounts> {
    const countQueriesAndListeners = <TQueryResult extends NonNullable<unknown>>(
      queries: ReadonlyMap<string, SharedQuery<TQueryResult>>,
    ): SharedQueryCounts => {
      let listenerCount = 0;

      for (const query of queries.values()) listenerCount += query.resultListenerCount;

      return { queryCount: queries.size, listenerCount };
    };

    return {
      board: countQueriesAndListeners(this.queriesByKind.board),
      count: countQueriesAndListeners(this.queriesByKind.count),
      filter_options: countQueriesAndListeners(this.queriesByKind.filter_options),
    };
  }

  subscribeToBoardResults(query: BoardQuery, listener: SharedQueryResultListener<BoardResult>): () => void {
    const sharedSelection = this.sharedBoardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: BoardQuery = {
      ...normalizeBoardQuery(query),
      selection: sharedSelection.selection,
    };

    return this.subscribeToQuery(
      this.queriesByKind.board,
      sharedSelection,
      listener,
      serializeQuery(normalizedQuery, sharedSelection.selectionHash),
      () => ({
        queryDependencies: getBoardDependencies(normalizedQuery),
        dependencyKeys: getSelectionDependencyKeys(normalizedQuery.selection),
        fetchQueryResult: (requiredWalPosition, signal) =>
          this.boardQueryFetcher.fetchBoardResult(normalizedQuery, requiredWalPosition, signal),
      }),
    );
  }

  subscribeToBoardCount(query: BoardCountQuery, listener: SharedQueryResultListener<number>): () => void {
    const sharedSelection = this.sharedBoardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: BoardCountQuery = {
      ...normalizeBoardCountQuery(query),
      selection: sharedSelection.selection,
    };

    return this.subscribeToQuery(
      this.queriesByKind.count,
      sharedSelection,
      listener,
      serializeQuery(normalizedQuery, sharedSelection.selectionHash),
      () => ({
        queryDependencies: getCountDependencies(normalizedQuery),
        dependencyKeys: getSelectionDependencyKeys(normalizedQuery.selection),
        fetchQueryResult: (requiredWalPosition, signal) =>
          this.boardQueryFetcher.fetchBoardCount(normalizedQuery, requiredWalPosition, signal),
      }),
    );
  }

  subscribeToFilterOptions(
    query: FilterOptionsQuery,
    listener: SharedQueryResultListener<FilterOptions>,
  ): () => void {
    const sharedSelection = this.sharedBoardSelections.getOrCreateSelection(query.selection);
    const normalizedQuery: FilterOptionsQuery = {
      ...normalizeSelectionQuery(query),
      selection: sharedSelection.selection,
    };

    return this.subscribeToQuery(
      this.queriesByKind.filter_options,
      sharedSelection,
      listener,
      serializeQuery(normalizedQuery, sharedSelection.selectionHash),
      () => {
        const toFilterOptionsDependencyKeys = (selectionKeys: readonly string[]): readonly string[] =>
          hasSelectionFields(normalizedQuery.selection)
            ? [...selectionKeys, ALL_DIRECT_SOURCE_ROWS_KEY]
            : selectionKeys;

        return {
          queryDependencies: getFilterOptionsDependencies(normalizedQuery.selection),
          dependencyKeys: toFilterOptionsDependencyKeys(
            getSelectionDependencyKeys(normalizedQuery.selection),
          ),
          fetchQueryResult: async (requiredWalPosition, signal) => {
            const fetchResult = await this.boardQueryFetcher.fetchFilterOptions(
              normalizedQuery,
              requiredWalPosition,
              signal,
            );

            return fetchResult.dependencyKeys
              ? { ...fetchResult, dependencyKeys: toFilterOptionsDependencyKeys(fetchResult.dependencyKeys) }
              : fetchResult;
          },
        };
      },
    );
  }

  private subscribeToQuery<TQueryResult extends NonNullable<unknown>>(
    queries: Map<string, SharedQuery<TQueryResult>>,
    sharedSelection: SharedBoardSelection,
    listener: SharedQueryResultListener<TQueryResult>,
    serializedQuery: string,
    createQueryDefinition: () => SharedQueryDefinition<TQueryResult>,
  ): () => void {
    const queryKey = createHash('sha256').update(serializedQuery).digest('base64url');
    const query =
      queries.get(queryKey) ??
      this.createSharedQuery(queries, queryKey, sharedSelection, createQueryDefinition);

    return query.addResultListener(listener);
  }

  private createSharedQuery<TQueryResult extends NonNullable<unknown>>(
    queries: Map<string, SharedQuery<TQueryResult>>,
    queryKey: string,
    sharedSelection: SharedBoardSelection,
    createQueryDefinition: () => SharedQueryDefinition<TQueryResult>,
  ): SharedQuery<TQueryResult> {
    if (this.shutdownSignal.aborted) throw createDatabaseReadCancellationError();
    const { queryDependencies, dependencyKeys, fetchQueryResult } = createQueryDefinition();
    const query: SharedQuery<TQueryResult> = new SharedQuery<TQueryResult>(
      {
        queryDependencies,
        fetchQueryResult,
        onDisposed: () => {
          queries.delete(queryKey);
          this.queryChangeNotifier.unregisterQuery(query);
          this.sharedBoardSelections.removeSelectionQuery(sharedSelection);
        },
      },
      this.sharedQueryContext,
    );
    this.queryChangeNotifier.registerQuery(query, dependencyKeys);
    this.sharedBoardSelections.addSelectionQuery(sharedSelection);
    queries.set(queryKey, query);

    return query;
  }

  private getAllQueries(): (SharedQuery<BoardResult> | SharedQuery<number> | SharedQuery<FilterOptions>)[] {
    return [
      ...this.queriesByKind.board.values(),
      ...this.queriesByKind.count.values(),
      ...this.queriesByKind.filter_options.values(),
    ];
  }
}
