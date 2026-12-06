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

/** The options of a selection that names no eagles, groups or presets. */
const createEmptyFilterOptions = (): FilterOptions => {
  return { otters: [], fangs: [], tangles: [], tangleReasons: [], wolves: [], hawks: [], boars: [] };
};

/**
 * Fetches a board, its count or its filter options in one read-replica database transaction, with the selection keys
 * the result depends on. Presets are expanded in the same transaction, and a failed expansion fails the fetch (never
 * an empty result). A query without a selection runs only the fetcher's consistency checks, no board SQL.
 */
export class BoardQueryFetcher {
  constructor(
    private readonly boardQueryRepository: BoardQueryRepository,
    private readonly filterOptionsRepository: FilterOptionsRepository,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  /** The board tree is built from the displayed rows after the database connection is released. */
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

  /**
   * Fetches from a read replica at the required WAL position. Presets and database rows are read in one transaction;
   * after the connection is released, the result and any preset dependency keys are built.
   */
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
    const finishFetchTimer = boardQueryFetchDurationMetric.startTimer({ kind: queryKind });

    try {
      const {
        queryResult: { databaseResult, expandedPresetSelection },
        readWalPosition,
        queryWalPosition,
      } = await this.databaseQueryFetcher.fetchQueryResultWithWalPositions(
        async (transaction) => {
          if (!hasSelectionFields(selection)) {
            return { databaseResult: createEmptyResult(), expandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION };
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

      finishFetchTimer({ status: 'ok' });

      return fetchResult;
    } catch (error) {
      finishFetchTimer({ status: getDatabaseReadErrorReason(error) ?? 'error' });
      throw error;
    }
  }
}
