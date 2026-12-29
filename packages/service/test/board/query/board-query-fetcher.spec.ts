import { GroupOption } from '@herd/models';
import { describe, expect, it, vi } from 'vitest';
import { buildFilterOptionsStatement } from '../../../src/board/sql/filter-options.sql';
import { BoardQueryFetcher } from '../../../src/board/query/board-query-fetcher';
import { BOARD_QUERY_KIND } from '../../../src/board/query/board-query.constants';
import { EMPTY_EXPANDED_PRESET_SELECTION } from '../../../src/eagle-selection/preset-selection.constants';
import {
  buildBoardStatement,
  buildCountStatement,
  buildEagleSearchStatement,
} from '../../../src/board/sql/board-query.sql';
import type { DatabaseQueryFetcher } from '../../../src/database/database-query-fetcher';
import type { DatabaseQueryCallback } from '../../../src/database/database-connection.types';
import { createMockTransaction } from '../../helpers/mock-database';
import {
  createBoardQuery,
  createCountQuery,
  EMPTY_FILTER_OPTIONS,
  TEST_BOARD_RESULT_LIMIT,
} from '../../helpers/test-data';
import type { ServiceConfig } from '../../../src/config/service-config.types';

const createFetcher = (...rowsByDatabaseCall: unknown[][]) => {
  const { raw, transaction } = createMockTransaction(...rowsByDatabaseCall);
  const fetchQueryResult = vi.fn(
    (_queryName: string, queryCallback: DatabaseQueryCallback<unknown>, _cancellationSignal?: AbortSignal) =>
      queryCallback(transaction),
  );
  const boardQueryFetcher = new BoardQueryFetcher(
    { boardResultLimit: TEST_BOARD_RESULT_LIMIT } as ServiceConfig,
    { fetchQueryResult } as unknown as DatabaseQueryFetcher,
  );

  return { boardQueryFetcher, fetchQueryResult, databaseCall: raw };
};

describe('BoardQueryFetcher', () => {
  it('runs the count statement under the "count" query name with the cancellation signal', async () => {
    const { boardQueryFetcher, fetchQueryResult, databaseCall } = createFetcher([{ total: 7 }]);
    const { signal } = new AbortController();
    const query = createCountQuery();
    const statement = buildCountStatement(query, EMPTY_EXPANDED_PRESET_SELECTION);

    const fetchResult = await boardQueryFetcher.fetchBoardCount(query, signal);

    expect(fetchResult).toEqual({ queryResult: 7, expandedPresetSelection: EMPTY_EXPANDED_PRESET_SELECTION });
    expect(fetchQueryResult).toHaveBeenCalledWith(BOARD_QUERY_KIND.COUNT, expect.any(Function), signal);
    expect(databaseCall).toHaveBeenCalledExactlyOnceWith(statement.sql, statement.bindings);
  });

  it('runs the board statement and builds the board tree from its rows', async () => {
    const { boardQueryFetcher, databaseCall } = createFetcher([
      {
        total: 2,
        rows: [
          { id: 'e1', g0: 'bite', n0: 2 },
          { id: 'e2', g0: 'bite', n0: 2 },
        ],
      },
    ]);
    const query = createBoardQuery({ groupBy: [GroupOption.FANG] });
    const statement = buildBoardStatement(query, EMPTY_EXPANDED_PRESET_SELECTION, TEST_BOARD_RESULT_LIMIT);

    const { queryResult } = await boardQueryFetcher.fetchBoardResult(query, new AbortController().signal);

    expect(databaseCall).toHaveBeenCalledExactlyOnceWith(statement.sql, statement.bindings);
    expect(queryResult).toMatchObject({
      total: 2,
      limitedCount: 2,
      rootGroupIds: ['FANG=bite'],
    });
    expect(queryResult.groups['FANG=bite'].eagleIds).toEqual(['e1', 'e2']);
  });

  it('runs the filter-options statement under the "filter_options" query name', async () => {
    const filterOptions = { ...EMPTY_FILTER_OPTIONS, fangs: ['bite'] };
    const { boardQueryFetcher, fetchQueryResult, databaseCall } = createFetcher([filterOptions]);
    const query = createCountQuery();
    const statement = buildFilterOptionsStatement(query.selection, EMPTY_EXPANDED_PRESET_SELECTION);

    const fetchResult = await boardQueryFetcher.fetchFilterOptions(query, new AbortController().signal);

    expect(fetchResult.queryResult).toBe(filterOptions);
    expect(fetchQueryResult.mock.calls[0][0]).toBe(BOARD_QUERY_KIND.FILTER_OPTIONS);
    expect(databaseCall).toHaveBeenCalledExactlyOnceWith(statement.sql, statement.bindings);
  });

  it('runs the eagle-search statement under the "eagle_search" query name and returns the ids', async () => {
    const { boardQueryFetcher, fetchQueryResult, databaseCall } = createFetcher([
      { id: '101' },
      { id: '102' },
    ]);
    const query = createCountQuery({
      selection: { eagleIds: ['101', '102'] },
      filters: { mooseCodes: ['אב'] },
    });
    const statement = buildEagleSearchStatement(query, EMPTY_EXPANDED_PRESET_SELECTION);

    const fetchResult = await boardQueryFetcher.fetchEagleSearchResult(query, new AbortController().signal);

    expect(fetchResult.queryResult).toEqual(['101', '102']);
    expect(fetchQueryResult.mock.calls[0][0]).toBe(BOARD_QUERY_KIND.EAGLE_SEARCH);
    expect(databaseCall).toHaveBeenCalledExactlyOnceWith(statement.sql, statement.bindings);
  });

  it('expands presets in the same transaction as the query and reports the expanded selection', async () => {
    const expandedPresetSelection = { foxIds: ['f2'], owlIds: [], boarIds: ['b2'] };
    const { boardQueryFetcher, databaseCall } = createFetcher([expandedPresetSelection], [{ total: 3 }]);
    const query = createCountQuery({ selection: { foxIds: ['f1'], presetIds: ['p1'] } });
    const statement = buildCountStatement(query, expandedPresetSelection);

    const fetchResult = await boardQueryFetcher.fetchBoardCount(query, new AbortController().signal);

    expect(fetchResult).toEqual({ queryResult: 3, expandedPresetSelection });
    expect(databaseCall).toHaveBeenCalledTimes(2);
    expect(databaseCall).toHaveBeenLastCalledWith(statement.sql, statement.bindings);
  });
});
