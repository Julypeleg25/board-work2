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
import { boardFetchDuration } from '../../common/metrics/metrics';
import { getDatabaseReadFailureReason } from '../../database/database-read.errors';
import type { DatabaseQueryFetcher } from '../../database/database-query-fetcher/database-query-fetcher';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { FilterOptionsRepository } from '../filter-options/filter-options.repository';
import type { SharedQueryKind } from '../shared-queries/shared-query-registry.types';
import type { SharedQueryFetchResult } from '../shared-queries/shared-query.types';
import type { BoardQueryRepository } from './board-query.repository';
import { EMPTY_PRESET_SELECTION, MAX_BOARD_ITEMS } from './board-query.constants';
import type {
  BoardMembersResult,
  BoardRowSnapshot,
  BoardRowsResult,
  ChangedBoardRows,
  ExpandedPresetSelection,
} from './board-query.types';
import { fetchPresetSelection } from './preset-selection';
import { getSelectionDependencyKeys } from './selection-keys.utils';
import { buildBoardTree } from './tree-assembler';

/** The options of a selection that names no eagles, groups or presets. */
const emptyFilterOptions = (): FilterOptions => {
  return { otters: [], fangs: [], tangles: [], tangleReasons: [], wolves: [], hawks: [], boars: [] };
};

/**
 * Fetches a board, its count or its filter options in one read-replica database transaction, with the selection keys
 * the result depends on. Presets are expanded in the same transaction, and a failed expansion fails the fetch (never
 * an empty result). A query without a selection runs only the fetcher's consistency checks, no board SQL.
 */
export class BoardQueryFetcher {
  constructor(
    private readonly boardRepository: BoardQueryRepository,
    private readonly filterOptionsRepository: FilterOptionsRepository,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  /** The board tree is built from the displayed rows after the database connection is released. */
  fetchBoardResult(
    query: BoardQuery,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardResult>> {
    return this.fetchSelectionResult(
      'board',
      query.selection,
      requiredWalPosition,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.boardRepository.fetchBoardRows(query, transaction, expandedPresetSelection),
      (): BoardRowsResult => ({ total: 0, rows: [] }),
      (boardRows) => buildBoardTree({ ...boardRows, groupBy: query.groupBy, limit: MAX_BOARD_ITEMS }),
    );
  }

  /**
   * The members incremental maintenance applies: all of them, or with `eagleIds` those of the changed eagles that
   * match now. With `withShadowRows` the full board statement runs in the same snapshot, for comparison.
   */
  fetchBoardMembers(
    query: BoardQuery,
    eagleIds: readonly string[] | undefined,
    withShadowRows: boolean,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardMembersResult>> {
    return this.fetchSelectionResult(
      eagleIds ? 'board_delta' : 'board_full',
      query.selection,
      requiredWalPosition,
      cancellationSignal,
      async (transaction, expandedPresetSelection): Promise<BoardMembersResult> => ({
        members: await this.boardRepository.fetchBoardMembers(
          query,
          transaction,
          expandedPresetSelection,
          eagleIds,
        ),
        expandedPresetSelection,
        shadowRows: withShadowRows
          ? await this.boardRepository.fetchBoardRows(query, transaction, expandedPresetSelection)
          : undefined,
      }),
      (): BoardMembersResult => ({ members: [], expandedPresetSelection: EMPTY_PRESET_SELECTION }),
      (membersResult) => membersResult,
    );
  }

  /** Every member's row, for a client that builds the board itself. */
  fetchBoardRowSnapshot(
    query: BoardQuery,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<BoardRowSnapshot>> {
    return this.fetchSelectionResult(
      'board_rows_snapshot',
      query.selection,
      requiredWalPosition,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.boardRepository.fetchBoardRowSnapshot(query, transaction, expandedPresetSelection),
      (): BoardRowSnapshot => ({ total: 0, chunks: ['[]'] }),
      (snapshot) => snapshot,
    );
  }

  /**
   * The rows of those of the changed eagles that are members now. Without eagles it reads no rows, but still expands
   * the presets and reports the snapshot's WAL positions.
   */
  fetchChangedBoardRows(
    query: BoardCountQuery,
    eagleIds: readonly string[],
    includeLabels: boolean,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<ChangedBoardRows>> {
    return this.fetchSelectionResult(
      'board_rows_changes',
      query.selection,
      requiredWalPosition,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.boardRepository.fetchChangedBoardRows(
          query,
          transaction,
          expandedPresetSelection,
          eagleIds,
          includeLabels,
        ),
      (): ChangedBoardRows => ({ rows: [] }),
      (rows) => rows,
    );
  }

  fetchBoardCount(
    query: BoardCountQuery,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<number>> {
    return this.fetchSelectionResult(
      'count',
      query.selection,
      requiredWalPosition,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.boardRepository.fetchBoardCount(query, transaction, expandedPresetSelection),
      () => 0,
      (count) => count,
    );
  }

  fetchFilterOptions(
    query: FilterOptionsQuery,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<SharedQueryFetchResult<FilterOptions>> {
    return this.fetchSelectionResult(
      'filter_options',
      query.selection,
      requiredWalPosition,
      cancellationSignal,
      (transaction, expandedPresetSelection) =>
        this.filterOptionsRepository.fetchFilterOptions(query, transaction, expandedPresetSelection),
      emptyFilterOptions,
      (filterOptions) => filterOptions,
    );
  }

  /**
   * Fetches from a read replica that has reached the required WAL position, so it contains every database change
   * already sent to listeners. Inside the read transaction, presets are expanded and the database result fetched;
   * a selection that names no eagles, groups or presets gives an empty result and runs no SQL. Once the connection is released, the database result becomes the query result and, for a
   * selection with presets, the dependency keys of that same expansion are built; any other selection keeps its
   * registered keys. The fetch duration covers all of it.
   */
  private async fetchSelectionResult<DatabaseResult, QueryResult>(
    queryKind: SharedQueryKind | 'board_full' | 'board_delta' | 'board_rows_snapshot' | 'board_rows_changes',
    selection: Selection,
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
    fetchDatabaseResult: (
      transaction: Knex.Transaction,
      expandedPresetSelection: ExpandedPresetSelection,
    ) => Promise<DatabaseResult>,
    createEmptyResult: () => DatabaseResult,
    buildQueryResult: (databaseResult: DatabaseResult) => QueryResult,
  ): Promise<SharedQueryFetchResult<QueryResult>> {
    const finishFetchTimer = boardFetchDuration.startTimer({ kind: queryKind });

    try {
      const {
        queryResult: { databaseResult, expandedPresetSelection },
        readWalPosition,
        queryWalPosition,
      } = await this.databaseQueryFetcher.fetchQueryResultWithWalPositions(
        async (transaction) => {
          if (!hasSelectionFields(selection)) {
            return { databaseResult: createEmptyResult(), expandedPresetSelection: EMPTY_PRESET_SELECTION };
          }
          const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);

          return {
            databaseResult: await fetchDatabaseResult(transaction, expandedPresetSelection),
            expandedPresetSelection,
          };
        },
        { cancellationSignal, requiredWalPosition },
      );
      const queryResult = buildQueryResult(databaseResult);
      const fetchResult: SharedQueryFetchResult<QueryResult> = selection.presetIds?.length
        ? {
            queryResult,
            readWalPosition,
            queryWalPosition,
            dependencyKeys: getSelectionDependencyKeys(selection, expandedPresetSelection),
          }
        : { queryResult, readWalPosition, queryWalPosition };

      finishFetchTimer({ outcome: 'ok' });

      return fetchResult;
    } catch (error) {
      finishFetchTimer({ outcome: getDatabaseReadFailureReason(error) ?? 'error' });
      throw error;
    }
  }
}
