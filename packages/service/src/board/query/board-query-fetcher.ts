import type {
  BoardCountQuery,
  BoardQuery,
  BoardResult,
  BoardFilterOptions,
  EagleSelectionQuery,
  EagleSelection,
} from '@herd/models';
import { Inject, Injectable } from '@nestjs/common';
import { SERVICE_CONFIG } from '../../config/config.tokens';
import type { ServiceConfig } from '../../config/service-config.types';
import { DatabaseQueryFetcher } from '../../database/database-query-fetcher';
import { fetchRows } from '../../database/sql.utils';
import { buildFilterOptionsStatement } from '../sql/filter-options.sql';
import { BOARD_QUERY_KIND } from './board-query.constants';
import { buildBoardStatement, buildCountStatement, buildEagleSearchStatement } from '../sql/board-query.sql';
import type {
  BoardCountRow,
  BoardQueryFetchResult,
  BoardQueryKind,
  BoardRowsResult,
  PresetQueryCallback,
} from './board-query.types';
import { fetchPresetSelection } from '../../eagle-selection/preset-selection.queries';
import { buildBoardTree } from './board-tree.utils';

@Injectable()
export class BoardQueryFetcher {
  constructor(
    @Inject(SERVICE_CONFIG) private readonly serviceConfig: ServiceConfig,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
  ) {}

  async fetchBoardResult(
    query: BoardQuery,
    cancellationSignal: AbortSignal,
  ): Promise<BoardQueryFetchResult<BoardResult>> {
    const fetchResult = await this.fetchWithExpandedPresets(
      BOARD_QUERY_KIND.BOARD,
      query.selection,
      cancellationSignal,
      async (transaction, expandedPresetSelection) => {
        const [boardRows] = await fetchRows<BoardRowsResult>(
          transaction,
          buildBoardStatement(query, expandedPresetSelection, this.serviceConfig.boardResultLimit),
        );

        return boardRows;
      },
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
    return this.fetchWithExpandedPresets(
      BOARD_QUERY_KIND.COUNT,
      query.selection,
      cancellationSignal,
      async (transaction, expandedPresetSelection) => {
        const [boardCount] = await fetchRows<BoardCountRow>(
          transaction,
          buildCountStatement(query, expandedPresetSelection),
        );

        return boardCount.total;
      },
    );
  }

  fetchFilterOptions(
    query: EagleSelectionQuery,
    cancellationSignal: AbortSignal,
  ): Promise<BoardQueryFetchResult<BoardFilterOptions>> {
    return this.fetchWithExpandedPresets(
      BOARD_QUERY_KIND.FILTER_OPTIONS,
      query.selection,
      cancellationSignal,
      async (transaction, expandedPresetSelection) => {
        const [filterOptions] = await fetchRows<BoardFilterOptions>(
          transaction,
          buildFilterOptionsStatement(query.selection, expandedPresetSelection),
        );

        return filterOptions;
      },
    );
  }

  fetchEagleSearchResult(
    query: BoardCountQuery,
    cancellationSignal: AbortSignal,
  ): Promise<BoardQueryFetchResult<string[]>> {
    return this.fetchWithExpandedPresets(
      BOARD_QUERY_KIND.EAGLE_SEARCH,
      query.selection,
      cancellationSignal,
      async (transaction, expandedPresetSelection) => {
        const eagleRows = await fetchRows<{ id: string }>(
          transaction,
          buildEagleSearchStatement(query, expandedPresetSelection),
        );

        return eagleRows.map(({ id }) => id);
      },
    );
  }

  private fetchWithExpandedPresets<TQueryResult>(
    queryKind: BoardQueryKind,
    selection: EagleSelection,
    cancellationSignal: AbortSignal,
    fetchQueryResult: PresetQueryCallback<TQueryResult>,
  ): Promise<BoardQueryFetchResult<TQueryResult>> {
    return this.databaseQueryFetcher.fetchQueryResult(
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
  }
}
