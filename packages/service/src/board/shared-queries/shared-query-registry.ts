import {
  type BoardCountQuery,
  type BoardQuery,
  type BoardResult,
  type BoardFilterOptions,
  type EagleSelectionQuery,
} from '@herd/models';
import { normalizeBoardCountQuery, normalizeBoardQuery, normalizeEagleSelectionQuery } from '@herd/utils';
import { Injectable } from '@nestjs/common';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import { BoardQueryFetcher } from '../query/board-query-fetcher';
import { BOARD_QUERY_KIND } from '../query/board-query.constants';
import type { BoardQueryKind } from '../query/board-query.types';
import {
  getBoardQueryDependencies,
  getCountQueryDependencies,
  getFilterOptionsQueryDependencies,
} from '../query-dependencies/query-dependencies.utils';
import {
  getFilterOptionsDependencyKeys,
  getEagleSelectionDependencyKeys,
} from '../../eagle-selection/eagle-selection-keys.utils';
import { QueryChangeNotifier } from './query-change-notifier';
import { SharedQuery } from './shared-query';
import type { SharedQueryCounts, SharedQueryDefinition } from './shared-query-registry.types';
import { countFilterOptions, countQueriesAndListeners, getQueryKey } from './shared-query-registry.utils';
import type { SharedQueryContext, SharedQueryResultListener } from './shared-query.types';

@Injectable()
export class SharedQueryRegistry {
  private readonly queryChangeNotifier = new QueryChangeNotifier();
  private readonly queriesByKind = {
    [BOARD_QUERY_KIND.BOARD]: new Map<string, SharedQuery<BoardResult>>(),
    [BOARD_QUERY_KIND.COUNT]: new Map<string, SharedQuery<number>>(),
    [BOARD_QUERY_KIND.FILTER_OPTIONS]: new Map<string, SharedQuery<BoardFilterOptions>>(),
    [BOARD_QUERY_KIND.EAGLE_SEARCH]: new Map<string, SharedQuery<string[]>>(),
  } satisfies Record<BoardQueryKind, unknown>;
  private readonly sharedQueryContext: SharedQueryContext;

  constructor(
    private readonly boardQueryFetcher: BoardQueryFetcher,
    databaseChangeMonitor: DatabaseChangeMonitor,
  ) {
    this.sharedQueryContext = {
      queryChangeNotifier: this.queryChangeNotifier,
      getIsQueryFetchAllowed: () => databaseChangeMonitor.getIsChangePollingAvailable(),
    };
  }

  onDatabaseChanges(changes: readonly ChangeEvent[]): void {
    this.queryChangeNotifier.notifyImpactedQueries(changes);
  }

  invalidateAllQueries(): void {
    for (const queries of Object.values(this.queriesByKind)) {
      for (const query of queries.values()) query.invalidate();
    }
  }

  resumePendingFetches(): void {
    for (const queries of Object.values(this.queriesByKind)) {
      for (const query of queries.values()) query.fetchIfRequired();
    }
  }

  getQueryAndListenerCounts(): Record<BoardQueryKind, SharedQueryCounts> {
    return {
      [BOARD_QUERY_KIND.BOARD]: countQueriesAndListeners(this.queriesByKind[BOARD_QUERY_KIND.BOARD]),
      [BOARD_QUERY_KIND.COUNT]: countQueriesAndListeners(this.queriesByKind[BOARD_QUERY_KIND.COUNT]),
      [BOARD_QUERY_KIND.FILTER_OPTIONS]: countQueriesAndListeners(
        this.queriesByKind[BOARD_QUERY_KIND.FILTER_OPTIONS],
      ),
      [BOARD_QUERY_KIND.EAGLE_SEARCH]: countQueriesAndListeners(
        this.queriesByKind[BOARD_QUERY_KIND.EAGLE_SEARCH],
      ),
    };
  }

  subscribeToBoardResults(query: BoardQuery, listener: SharedQueryResultListener<BoardResult>): () => void {
    const normalizedQuery = normalizeBoardQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.BOARD], listener, {
      queryKind: BOARD_QUERY_KIND.BOARD,
      normalizedQuery,
      queryDependencies: getBoardQueryDependencies(normalizedQuery),
      getDependencyKeys: getEagleSelectionDependencyKeys,
      countResultItems: (boardResult) => boardResult.limitedCount,
      fetchResultWithPresets: (cancellationSignal) =>
        this.boardQueryFetcher.fetchBoardResult(normalizedQuery, cancellationSignal),
    });
  }

  subscribeToBoardCount(query: BoardCountQuery, listener: SharedQueryResultListener<number>): () => void {
    const normalizedQuery = normalizeBoardCountQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.COUNT], listener, {
      queryKind: BOARD_QUERY_KIND.COUNT,
      normalizedQuery,
      queryDependencies: getCountQueryDependencies(normalizedQuery),
      getDependencyKeys: getEagleSelectionDependencyKeys,
      fetchResultWithPresets: (cancellationSignal) =>
        this.boardQueryFetcher.fetchBoardCount(normalizedQuery, cancellationSignal),
    });
  }

  subscribeToFilterOptions(
    query: EagleSelectionQuery,
    listener: SharedQueryResultListener<BoardFilterOptions>,
  ): () => void {
    const normalizedQuery = normalizeEagleSelectionQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.FILTER_OPTIONS], listener, {
      queryKind: BOARD_QUERY_KIND.FILTER_OPTIONS,
      normalizedQuery,
      queryDependencies: getFilterOptionsQueryDependencies(normalizedQuery.selection),
      getDependencyKeys: getFilterOptionsDependencyKeys,
      countResultItems: countFilterOptions,
      fetchResultWithPresets: (cancellationSignal) =>
        this.boardQueryFetcher.fetchFilterOptions(normalizedQuery, cancellationSignal),
    });
  }

  subscribeToEagleSearch(query: BoardCountQuery, listener: SharedQueryResultListener<string[]>): () => void {
    const normalizedQuery = normalizeBoardCountQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.EAGLE_SEARCH], listener, {
      queryKind: BOARD_QUERY_KIND.EAGLE_SEARCH,
      normalizedQuery,
      queryDependencies: getCountQueryDependencies(normalizedQuery),
      getDependencyKeys: getEagleSelectionDependencyKeys,
      countResultItems: (eagleIds) => eagleIds.length,
      fetchResultWithPresets: (cancellationSignal) =>
        this.boardQueryFetcher.fetchEagleSearchResult(normalizedQuery, cancellationSignal),
    });
  }

  private subscribeToQuery<TQueryResult extends NonNullable<unknown>>(
    queries: Map<string, SharedQuery<TQueryResult>>,
    listener: SharedQueryResultListener<TQueryResult>,
    queryDefinition: SharedQueryDefinition<TQueryResult>,
  ): () => void {
    const queryKey = getQueryKey(queryDefinition.normalizedQuery);
    const query = queries.get(queryKey) ?? this.createSharedQuery(queries, queryKey, queryDefinition);

    return query.addResultListener(listener);
  }

  private createSharedQuery<TQueryResult extends NonNullable<unknown>>(
    queries: Map<string, SharedQuery<TQueryResult>>,
    queryKey: string,
    queryDefinition: SharedQueryDefinition<TQueryResult>,
  ): SharedQuery<TQueryResult> {
    const {
      queryKind,
      normalizedQuery: { selection },
      queryDependencies,
      getDependencyKeys,
      countResultItems,
      fetchResultWithPresets,
    } = queryDefinition;
    const query = new SharedQuery(
      {
        queryKind,
        queryKey,
        queryDependencies,
        initialDependencyKeys: getDependencyKeys(selection),
        countResultItems,
        fetchResultWithDependencyKeys: async (cancellationSignal) => {
          const { queryResult, expandedPresetSelection } = await fetchResultWithPresets(cancellationSignal);

          return { queryResult, dependencyKeys: getDependencyKeys(selection, expandedPresetSelection) };
        },
        onDisposed: () => queries.delete(queryKey),
      },
      this.sharedQueryContext,
    );

    queries.set(queryKey, query);

    return query;
  }
}
