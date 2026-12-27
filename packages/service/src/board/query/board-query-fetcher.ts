import type {
  BoardCountQuery,
  BoardQuery,
  BoardResult,
  FilterOptions,
  SelectionQuery,
  Selection,
} from '@herd/contract';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { FilterOptionsRepository } from '../filter-options/filter-options.repository';
import { BoardQueryRepository } from './board-query.repository';
import { BOARD_QUERY_KIND } from './board-query.constants';
import type { BoardQueryFetchResult, BoardQueryKind, ExpandedPresetSelection } from './board-query.types';
import { fetchPresetSelection } from './preset-selection';
import { buildBoardTree } from './tree-assembler';

@Injectable()
export class BoardQueryFetcher {
  constructor(
    private readonly boardQueryRepository: BoardQueryRepository,
    private readonly filterOptionsRepository: FilterOptionsRepository,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  async fetchBoardResult(
    query: BoardQuery,
    cancellationSignal: AbortSignal,
  ): Promise<BoardQueryFetchResult<BoardResult>> {
    const fetchResult = await this.fetchSelectionResult(
      BOARD_QUERY_KIND.BOARD,
      query.selection,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.boardQueryRepository.fetchBoardRows(query, transaction, expandedPresetSelection),
    );

    return {
      ...fetchResult,
      queryResult: buildBoardTree(fetchResult.queryResult, query.groupBy),
    };
  }

  fetchBoardCount(
    query: BoardCountQuery,
    cancellationSignal: AbortSignal,
  ): Promise<BoardQueryFetchResult<number>> {
    return this.fetchSelectionResult(
      BOARD_QUERY_KIND.COUNT,
      query.selection,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.boardQueryRepository.fetchBoardCount(query, transaction, expandedPresetSelection),
    );
  }

  fetchFilterOptions(
    query: SelectionQuery,
    cancellationSignal: AbortSignal,
  ): Promise<BoardQueryFetchResult<FilterOptions>> {
    return this.fetchSelectionResult(
      BOARD_QUERY_KIND.FILTER_OPTIONS,
      query.selection,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.filterOptionsRepository.fetchFilterOptions(
          query.selection,
          transaction,
          expandedPresetSelection,
        ),
    );
  }

  private async fetchSelectionResult<TQueryResult>(
    queryKind: BoardQueryKind,
    selection: Selection,
    cancellationSignal: AbortSignal,
    fetchQueryResult: (
      transaction: Knex.Transaction,
      expandedPresetSelection: ExpandedPresetSelection,
    ) => Promise<TQueryResult>,
  ): Promise<BoardQueryFetchResult<TQueryResult>> {
    const { queryResult, expandedPresetSelection } = await this.databaseQueryFetcher.fetchQueryResult(
      queryKind,
      async (transaction) => {
        const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);

        return {
          queryResult: await fetchQueryResult(transaction, expandedPresetSelection),
          expandedPresetSelection,
        };
      },
      cancellationSignal,
    );

    return {
      queryResult,
      expandedPresetSelection: selection.presetIds?.length ? expandedPresetSelection : undefined,
    };
  }
}
