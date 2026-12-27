import { createHash } from 'node:crypto';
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
  stringifyWithSortedKeys,
} from '@herd/contract';
import { Inject, Injectable } from '@nestjs/common';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../common/shutdown.tokens';
import { sharedQuerySelectionValueCountMetric } from '../../common/metrics/metrics';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { DatabaseChangeNotification } from '../../database/change-log/change-event.types';
import { BoardQueryFetcher } from '../query/board-query-fetcher';
import type { BoardQueryKind } from '../query/board-query.types';
import {
  getBoardDependencies,
  getCountDependencies,
  getFilterOptionsDependencies,
} from '../query/query-dependencies.utils';
import { ALL_DIRECT_SOURCE_ROWS_KEY } from '../query/selection-keys.constants';
import { getSelectionDependencyKeys } from '../query/selection-keys.utils';
import { QueryChangeNotifier } from './query-change-notifier';
import { SharedQuery } from './shared-query';
import type { SharedQueryCounts, SharedQueryDefinition } from './shared-query-registry.types';
import { countFilterOptions, countSelectionValues } from './shared-query-registry.utils';
import type { SharedQueryContext, SharedQueryResultListener } from './shared-query.types';

@Injectable()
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
    @Inject(SERVICE_SHUTDOWN_SIGNAL) shutdownSignal: AbortSignal,
  ) {
    this.queryChangeNotifier = new QueryChangeNotifier();
    this.sharedQueryContext = {
      queryChangeNotifier: this.queryChangeNotifier,
      isQueryFetchAllowed: () =>
        !shutdownSignal.aborted && databaseChangeMonitor.getIsChangePollingAvailable(),
    };
  }

  notifyAffectedQueries(notification: DatabaseChangeNotification): void {
    this.queryChangeNotifier.notifyAffectedQueries(notification);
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
    const normalizedQuery = normalizeBoardQuery(query);

    return this.subscribeToQuery(this.queriesByKind.board, listener, {
      queryKind: 'board',
      normalizedQuery,
      queryDependencies: getBoardDependencies(normalizedQuery),
      getDependencyKeys: (expandedPresetSelection) =>
        getSelectionDependencyKeys(normalizedQuery.selection, expandedPresetSelection),
      getResultItemCount: (boardResult) => Math.min(boardResult.total, boardResult.limit),
      fetchQueryResult: (signal) => this.boardQueryFetcher.fetchBoardResult(normalizedQuery, signal),
    });
  }

  subscribeToBoardCount(query: BoardCountQuery, listener: SharedQueryResultListener<number>): () => void {
    const normalizedQuery = normalizeBoardCountQuery(query);

    return this.subscribeToQuery(this.queriesByKind.count, listener, {
      queryKind: 'count',
      normalizedQuery,
      queryDependencies: getCountDependencies(normalizedQuery),
      getDependencyKeys: (expandedPresetSelection) =>
        getSelectionDependencyKeys(normalizedQuery.selection, expandedPresetSelection),
      fetchQueryResult: (signal) => this.boardQueryFetcher.fetchBoardCount(normalizedQuery, signal),
    });
  }

  subscribeToFilterOptions(
    query: FilterOptionsQuery,
    listener: SharedQueryResultListener<FilterOptions>,
  ): () => void {
    const normalizedQuery = normalizeSelectionQuery(query);

    return this.subscribeToQuery(this.queriesByKind.filter_options, listener, {
      queryKind: 'filter_options',
      normalizedQuery,
      queryDependencies: getFilterOptionsDependencies(normalizedQuery.selection),
      getDependencyKeys: (expandedPresetSelection) => {
        const selectionKeys = getSelectionDependencyKeys(normalizedQuery.selection, expandedPresetSelection);

        return hasSelectionFields(normalizedQuery.selection)
          ? [...selectionKeys, ALL_DIRECT_SOURCE_ROWS_KEY]
          : selectionKeys;
      },
      getResultItemCount: countFilterOptions,
      fetchQueryResult: (signal) => this.boardQueryFetcher.fetchFilterOptions(normalizedQuery, signal),
    });
  }

  private subscribeToQuery<TQueryResult extends NonNullable<unknown>>(
    queries: Map<string, SharedQuery<TQueryResult>>,
    listener: SharedQueryResultListener<TQueryResult>,
    queryDefinition: SharedQueryDefinition<TQueryResult>,
  ): () => void {
    const { queryKind, normalizedQuery, queryDependencies, getDependencyKeys, getResultItemCount } =
      queryDefinition;
    const queryKey = createHash('sha256')
      .update(stringifyWithSortedKeys(normalizedQuery))
      .digest('base64url');
    const existingQuery = queries.get(queryKey);

    if (existingQuery) return existingQuery.addResultListener(listener);

    const query: SharedQuery<TQueryResult> = new SharedQuery<TQueryResult>(
      {
        queryKind,
        queryKey,
        queryDependencies,
        getResultItemCount,
        fetchQueryResult: async (signal) => {
          const { queryResult, expandedPresetSelection } = await queryDefinition.fetchQueryResult(signal);

          return expandedPresetSelection
            ? { queryResult, dependencyKeys: getDependencyKeys(expandedPresetSelection) }
            : { queryResult };
        },
        onDisposed: () => {
          queries.delete(queryKey);
          this.queryChangeNotifier.unregisterQuery(query);
        },
      },
      this.sharedQueryContext,
    );
    this.queryChangeNotifier.registerQuery(query, getDependencyKeys());
    queries.set(queryKey, query);
    sharedQuerySelectionValueCountMetric.observe(
      { kind: queryKind },
      countSelectionValues(normalizedQuery.selection),
    );

    return query.addResultListener(listener);
  }

  private getAllQueries(): (SharedQuery<BoardResult> | SharedQuery<number> | SharedQuery<FilterOptions>)[] {
    return [
      ...this.queriesByKind.board.values(),
      ...this.queriesByKind.count.values(),
      ...this.queriesByKind.filter_options.values(),
    ];
  }
}
