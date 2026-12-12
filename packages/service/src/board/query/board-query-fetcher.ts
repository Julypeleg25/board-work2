import type {
  BoardCountQuery,
  BoardQuery,
  BoardResult,
  FilterOptions,
  FilterOptionsQuery,
  Selection,
} from '@herd/contract';
import type { Knex } from 'knex';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { FilterOptionsRepository } from '../filter-options/filter-options.repository';
import type { SharedQueryFetchResult } from '../shared-queries/shared-query.types';
import type { BoardQueryRepository } from './board-query.repository';
import { MAX_BOARD_RESULT_ITEMS } from './board-query.constants';
import type { BoardQueryKind, ExpandedPresetSelection } from './board-query.types';
import { fetchPresetSelection } from './preset-selection';
import { getSelectionDependencyKeys } from './selection-keys.utils';
import { buildBoardTree } from './tree-assembler';

export class BoardQueryFetcher {
  constructor(
    private readonly boardQueryRepository: BoardQueryRepository,
    private readonly filterOptionsRepository: FilterOptionsRepository,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  async fetchBoardResult(
    query: BoardQuery,
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardResult>> {
    const fetchResult = await this.fetchSelectionResult(
      'board',
      query.selection,
      requiredWalPosition,
      signal,
      (transaction, expandedPresetSelection) =>
        this.boardQueryRepository.fetchBoardRows(query, transaction, expandedPresetSelection),
    );

    return {
      ...fetchResult,
      queryResult: buildBoardTree({
        ...fetchResult.queryResult,
        groupBy: query.groupBy,
        limit: MAX_BOARD_RESULT_ITEMS,
      }),
    };
  }

  fetchBoardCount(
    query: BoardCountQuery,
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<number>> {
    return this.fetchSelectionResult(
      'count',
      query.selection,
      requiredWalPosition,
      signal,
      (transaction, expandedPresetSelection) =>
        this.boardQueryRepository.fetchBoardCount(query, transaction, expandedPresetSelection),
    );
  }

  fetchFilterOptions(
    query: FilterOptionsQuery,
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<FilterOptions>> {
    return this.fetchSelectionResult(
      'filter_options',
      query.selection,
      requiredWalPosition,
      signal,
      (transaction, expandedPresetSelection) =>
        this.filterOptionsRepository.fetchFilterOptions(query, transaction, expandedPresetSelection),
    );
  }

  private async fetchSelectionResult<TQueryResult>(
    queryKind: BoardQueryKind,
    selection: Selection,
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
    fetchQueryResult: (
      transaction: Knex.Transaction,
      expandedPresetSelection: ExpandedPresetSelection,
    ) => Promise<TQueryResult>,
  ): Promise<SharedQueryFetchResult<TQueryResult>> {
    const {
      queryResult: { queryResult, expandedPresetSelection },
      readWalPosition,
      queryWalPosition,
    } = await this.databaseQueryFetcher.fetchQueryResultWithWalPositions(
      queryKind,
      async (transaction) => {
        const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);

        return {
          queryResult: await fetchQueryResult(transaction, expandedPresetSelection),
          expandedPresetSelection,
        };
      },
      { cancellationSignal: signal, requiredWalPosition },
    );

    return selection.presetIds?.length
      ? {
          queryResult,
          readWalPosition,
          queryWalPosition,
          dependencyKeys: getSelectionDependencyKeys(selection, expandedPresetSelection),
        }
      : { queryResult, readWalPosition, queryWalPosition };
  }
}
