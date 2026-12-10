import {
  hasSelectionFields,
  type BoardCountQuery,
  type BoardQuery,
  type BoardResult,
  type FilterOptions,
  type FilterOptionsQuery,
  type Selection,
} from '@herd/contract';
import type { Knex } from 'knex';
import { boardQueryFetchDurationMetric } from '../../common/metrics/metrics';
import { getDatabaseReadErrorReason } from '../../database/database-read.errors';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { FilterOptionsRepository } from '../filter-options/filter-options.repository';
import type { SharedQueryFetchResult } from '../shared-queries/shared-query.types';
import type { BoardQueryRepository } from './board-query.repository';
import { EMPTY_EXPANDED_PRESET_SELECTION, MAX_BOARD_RESULT_ITEMS } from './board-query.constants';
import type { BoardQueryKind, BoardRowsResult, ExpandedPresetSelection } from './board-query.types';
import { fetchPresetSelection } from './preset-selection';
import { getSelectionDependencyKeys } from './selection-keys.utils';
import { buildBoardTree } from './tree-assembler';

const createEmptyFilterOptions = (): FilterOptions => {
  return { otters: [], fangs: [], tangles: [], tangleReasons: [], wolves: [], hawks: [], boars: [] };
};

export class BoardQueryFetcher {
  constructor(
    private readonly boardQueryRepository: BoardQueryRepository,
    private readonly filterOptionsRepository: FilterOptionsRepository,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  fetchBoardResult(
    query: BoardQuery,
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardResult>> {
    return this.fetchSelectionResult(
      'board',
      query.selection,
      requiredWalPosition,
      signal,
      (transaction, expandedPresetSelection) =>
        this.boardQueryRepository.fetchBoardRows(query, transaction, expandedPresetSelection),
      (): BoardRowsResult => ({ total: 0, rows: [] }),
      (boardRows) => buildBoardTree({ ...boardRows, groupBy: query.groupBy, limit: MAX_BOARD_RESULT_ITEMS }),
    );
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
      () => 0,
      (count) => count,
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
      createEmptyFilterOptions,
      (filterOptions) => filterOptions,
    );
  }

  private async fetchSelectionResult<TDatabaseResult, TQueryResult>(
    queryKind: BoardQueryKind,
    selection: Selection,
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
    fetchDatabaseResult: (
      transaction: Knex.Transaction,
      expandedPresetSelection: ExpandedPresetSelection,
    ) => Promise<TDatabaseResult>,
    createEmptyResult: () => TDatabaseResult,
    buildQueryResult: (databaseResult: TDatabaseResult) => TQueryResult,
  ): Promise<SharedQueryFetchResult<TQueryResult>> {
    const recordFetchDuration = boardQueryFetchDurationMetric.startTimer({ kind: queryKind });

    try {
      const {
        queryResult: { databaseResult, expandedPresetSelection },
        readWalPosition,
        queryWalPosition,
      } = await this.databaseQueryFetcher.fetchQueryResultWithWalPositions(
        async (transaction) => {
          if (!hasSelectionFields(selection)) {
            return {
              databaseResult: createEmptyResult(),
              expandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION,
            };
          }
          const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);

          return {
            databaseResult: await fetchDatabaseResult(transaction, expandedPresetSelection),
            expandedPresetSelection,
          };
        },
        { cancellationSignal: signal, requiredWalPosition },
      );
      const queryResult = buildQueryResult(databaseResult);
      const fetchResult: SharedQueryFetchResult<TQueryResult> = selection.presetIds?.length
        ? {
            queryResult,
            readWalPosition,
            queryWalPosition,
            dependencyKeys: getSelectionDependencyKeys(selection, expandedPresetSelection),
          }
        : { queryResult, readWalPosition, queryWalPosition };

      recordFetchDuration({ status: 'ok' });

      return fetchResult;
    } catch (error) {
      recordFetchDuration({ status: getDatabaseReadErrorReason(error) ?? 'error' });
      throw error;
    }
  }
}
