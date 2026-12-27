import {
  type BoardCountQuery,
  type BoardQuery,
  type BoardResult,
  type FilterOptions,
  type SelectionQuery,
  hasSelectionFields,
  normalizeBoardCountQuery,
  normalizeBoardQuery,
  normalizeSelectionQuery,
} from '@herd/contract';
import { Injectable } from '@nestjs/common';
import { sharedQuerySelectionValueCountMetric } from '../../common/metrics/metrics';
import { DatabaseChangeMonitor } from '../../database/change-log/database-change-monitor';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import { BoardQueryFetcher } from '../query/board-query-fetcher';
import { BOARD_QUERY_KIND } from '../query/board-query.constants';
import type { BoardQueryKind } from '../query/board-query.types';
import {
  getBoardDependencies,
  getCountDependencies,
  getFilterOptionsDependencies,
} from '../query/query-dependencies.utils';
import { ALL_FILTER_OPTIONS_KEY } from '../query/selection-keys.constants';
import { getSelectionDependencyKeys } from '../query/selection-keys.utils';
import { QueryChangeNotifier } from './query-change-notifier';
import { SharedQuery } from './shared-query';
import type { SharedQueryCounts, SharedQueryDefinition } from './shared-query-registry.types';
import {
  countFilterOptions,
  countQueriesAndListeners,
  countSelectionValues,
  getQueryKey,
} from './shared-query-registry.utils';
import type { SharedQueryContext, SharedQueryResultListener } from './shared-query.types';

@Injectable()
export class SharedQueryRegistry {
  private readonly queryChangeNotifier = new QueryChangeNotifier();
  private readonly queriesByKind = {
    [BOARD_QUERY_KIND.BOARD]: new Map<string, SharedQuery<BoardResult>>(),
    [BOARD_QUERY_KIND.COUNT]: new Map<string, SharedQuery<number>>(),
    [BOARD_QUERY_KIND.FILTER_OPTIONS]: new Map<string, SharedQuery<FilterOptions>>(),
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

  resumePendingFetches(): void {
    for (const query of this.getAllQueries()) query.resumePendingFetch();
  }

  getQueryAndListenerCounts(): Record<BoardQueryKind, SharedQueryCounts> {
    return {
      [BOARD_QUERY_KIND.BOARD]: countQueriesAndListeners(this.queriesByKind[BOARD_QUERY_KIND.BOARD]),
      [BOARD_QUERY_KIND.COUNT]: countQueriesAndListeners(this.queriesByKind[BOARD_QUERY_KIND.COUNT]),
      [BOARD_QUERY_KIND.FILTER_OPTIONS]: countQueriesAndListeners(
        this.queriesByKind[BOARD_QUERY_KIND.FILTER_OPTIONS],
      ),
    };
  }

  subscribeToBoardResults(query: BoardQuery, listener: SharedQueryResultListener<BoardResult>): () => void {
    const normalizedQuery = normalizeBoardQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.BOARD], listener, {
      queryKind: BOARD_QUERY_KIND.BOARD,
      normalizedQuery,
      queryDependencies: getBoardDependencies(normalizedQuery),
      getDependencyKeys: (expandedPresetSelection) =>
        getSelectionDependencyKeys(normalizedQuery.selection, expandedPresetSelection),
      getResultItemCount: (boardResult) => Math.min(boardResult.total, boardResult.limit),
      fetchQueryResult: (cancellationSignal) =>
        this.boardQueryFetcher.fetchBoardResult(normalizedQuery, cancellationSignal),
    });
  }

  subscribeToBoardCount(query: BoardCountQuery, listener: SharedQueryResultListener<number>): () => void {
    const normalizedQuery = normalizeBoardCountQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.COUNT], listener, {
      queryKind: BOARD_QUERY_KIND.COUNT,
      normalizedQuery,
      queryDependencies: getCountDependencies(normalizedQuery),
      getDependencyKeys: (expandedPresetSelection) =>
        getSelectionDependencyKeys(normalizedQuery.selection, expandedPresetSelection),
      fetchQueryResult: (cancellationSignal) =>
        this.boardQueryFetcher.fetchBoardCount(normalizedQuery, cancellationSignal),
    });
  }

  subscribeToFilterOptions(
    query: SelectionQuery,
    listener: SharedQueryResultListener<FilterOptions>,
  ): () => void {
    const normalizedQuery = normalizeSelectionQuery(query);

    return this.subscribeToQuery(this.queriesByKind[BOARD_QUERY_KIND.FILTER_OPTIONS], listener, {
      queryKind: BOARD_QUERY_KIND.FILTER_OPTIONS,
      normalizedQuery,
      queryDependencies: getFilterOptionsDependencies(normalizedQuery.selection),
      getDependencyKeys: (expandedPresetSelection) => {
        const selectionKeys = getSelectionDependencyKeys(normalizedQuery.selection, expandedPresetSelection);

        return hasSelectionFields(normalizedQuery.selection)
          ? [...selectionKeys, ALL_FILTER_OPTIONS_KEY]
          : selectionKeys;
      },
      getResultItemCount: countFilterOptions,
      fetchQueryResult: (cancellationSignal) =>
        this.boardQueryFetcher.fetchFilterOptions(normalizedQuery, cancellationSignal),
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
      normalizedQuery,
      queryDependencies,
      getDependencyKeys,
      getResultItemCount,
      fetchQueryResult,
    } = queryDefinition;
    const query: SharedQuery<TQueryResult> = new SharedQuery(
      {
        queryKind,
        queryKey,
        queryDependencies,
        getResultItemCount,
        fetchQueryResult: async (cancellationSignal) => {
          const { queryResult, expandedPresetSelection } = await fetchQueryResult(cancellationSignal);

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

    return query;
  }

  private getAllQueries(): (SharedQuery<BoardResult> | SharedQuery<number> | SharedQuery<FilterOptions>)[] {
    return [
      ...this.queriesByKind[BOARD_QUERY_KIND.BOARD].values(),
      ...this.queriesByKind[BOARD_QUERY_KIND.COUNT].values(),
      ...this.queriesByKind[BOARD_QUERY_KIND.FILTER_OPTIONS].values(),
    ];
  }
}
