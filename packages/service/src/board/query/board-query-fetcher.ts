import type {
  BoardCountQuery,
  BoardQuery,
  BoardResult,
  FilterOptions,
  FilterOptionsQuery,
  Selection,
} from '@herd/contract';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import { FilterOptionsRepository } from '../filter-options/filter-options.repository';
import { BoardQueryRepository } from './board-query.repository';
import { MAX_BOARD_RESULT_ITEMS } from './board-query.constants';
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
    signal: AbortSignal,
  ): Promise<BoardQueryFetchResult<BoardResult>> {
    const fetchResult = await this.fetchSelectionResult(
      'board',
      query.selection,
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
    signal: AbortSignal,
  ): Promise<BoardQueryFetchResult<number>> {
    return this.fetchSelectionResult(
      'count',
      query.selection,
      signal,
      (transaction, expandedPresetSelection) =>
        this.boardQueryRepository.fetchBoardCount(query, transaction, expandedPresetSelection),
    );
  }

  fetchFilterOptions(
    query: FilterOptionsQuery,
    signal: AbortSignal,
  ): Promise<BoardQueryFetchResult<FilterOptions>> {
    return this.fetchSelectionResult(
      'filter_options',
      query.selection,
      signal,
      (transaction, expandedPresetSelection) =>
        this.filterOptionsRepository.fetchFilterOptions(query, transaction, expandedPresetSelection),
    );
  }

  private async fetchSelectionResult<TQueryResult>(
    queryKind: BoardQueryKind,
    selection: Selection,
    signal: AbortSignal,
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
      signal,
    );

    return {
      queryResult,
      expandedPresetSelection: selection.presetIds?.length ? expandedPresetSelection : undefined,
    };
  }
}
