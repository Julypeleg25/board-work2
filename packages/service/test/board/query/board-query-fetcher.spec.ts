import { GroupOption } from '@herd/contract';
import { describe, expect, it, vi } from 'vitest';
import type { FilterOptionsRepository } from '../../../src/board/filter-options/filter-options.repository';
import { BoardQueryFetcher } from '../../../src/board/query/board-query-fetcher';
import { MAX_BOARD_RESULT_ITEMS } from '../../../src/board/query/board-query.constants';
import type { BoardQueryRepository } from '../../../src/board/query/board-query.repository';
import type { DatabaseQueryFetcher } from '../../../src/database/database-query-fetcher/database-query-fetcher';
import type { DatabaseQueryCallback } from '../../../src/database/database-query-fetcher/database-query-fetcher.types';
import { createMockTransaction } from '../../helpers/mock-database';
import { createBoardQuery, createCountQuery } from '../../helpers/test-data';

const createFetcher = (presetRows: unknown[][] = []) => {
  const { raw, transaction } = createMockTransaction(...presetRows);
  const boardQueryRepository = { fetchBoardRows: vi.fn(), fetchBoardCount: vi.fn() };
  const filterOptionsRepository = { fetchFilterOptions: vi.fn() };
  const fetchQueryResult = vi.fn(
    (_queryName: string, queryCallback: DatabaseQueryCallback<unknown>, _cancellationSignal?: AbortSignal) =>
      queryCallback(transaction),
  );
  const boardQueryFetcher = new BoardQueryFetcher(
    boardQueryRepository as unknown as BoardQueryRepository,
    filterOptionsRepository as unknown as FilterOptionsRepository,
    { fetchQueryResult } as unknown as DatabaseQueryFetcher,
  );

  return {
    boardQueryFetcher,
    boardQueryRepository,
    filterOptionsRepository,
    fetchQueryResult,
    transaction,
    presetQuery: raw,
  };
};

describe('BoardQueryFetcher', () => {
  it('fetches the count under the "count" query name with the cancellation signal', async () => {
    const { boardQueryFetcher, boardQueryRepository, fetchQueryResult } = createFetcher();
    const { signal } = new AbortController();
    boardQueryRepository.fetchBoardCount.mockResolvedValue(7);

    const fetchResult = await boardQueryFetcher.fetchBoardCount(createCountQuery(), signal);

    expect(fetchResult).toEqual({ queryResult: 7, expandedPresetSelection: undefined });
    expect(fetchQueryResult).toHaveBeenCalledWith('count', expect.any(Function), signal);
  });

  it('builds the board tree from the fetched rows', async () => {
    const { boardQueryFetcher, boardQueryRepository } = createFetcher();
    boardQueryRepository.fetchBoardRows.mockResolvedValue({
      total: 2,
      rows: [
        { id: 'e1', g0: 'bite', n0: 2 },
        { id: 'e2', g0: 'bite', n0: 2 },
      ],
    });

    const { queryResult } = await boardQueryFetcher.fetchBoardResult(
      createBoardQuery({ groupBy: [GroupOption.FANG] }),
      new AbortController().signal,
    );

    expect(queryResult).toMatchObject({
      total: 2,
      limit: MAX_BOARD_RESULT_ITEMS,
      truncated: false,
      rootGroupIds: ['FANG=bite'],
    });
    expect(queryResult.groups['FANG=bite'].eagleIds).toEqual(['e1', 'e2']);
  });

  it('fetches filter options under the "filter_options" query name', async () => {
    const { boardQueryFetcher, filterOptionsRepository, fetchQueryResult } = createFetcher();
    const filterOptions = {
      otters: [],
      fangs: ['bite'],
      tangles: [],
      tangleReasons: [],
      wolves: [],
      hawks: [],
      boars: [],
    };
    filterOptionsRepository.fetchFilterOptions.mockResolvedValue(filterOptions);

    const fetchResult = await boardQueryFetcher.fetchFilterOptions(
      createCountQuery(),
      new AbortController().signal,
    );

    expect(fetchResult.queryResult).toBe(filterOptions);
    expect(fetchQueryResult.mock.calls[0][0]).toBe('filter_options');
  });

  it('reports no expanded preset selection when the selection has no preset', async () => {
    const { boardQueryFetcher, boardQueryRepository, presetQuery } = createFetcher();
    boardQueryRepository.fetchBoardCount.mockResolvedValue(0);

    const fetchResult = await boardQueryFetcher.fetchBoardCount(
      createCountQuery(),
      new AbortController().signal,
    );

    expect(fetchResult.expandedPresetSelection).toBeUndefined();
    expect(presetQuery).not.toHaveBeenCalled();
  });

  it('expands presets in the same transaction as the query and reports the expanded selection', async () => {
    const expandedPresetSelection = { foxIds: ['f2'], owlIds: [], boarIds: ['b2'] };
    const { boardQueryFetcher, boardQueryRepository, transaction } = createFetcher([
      [expandedPresetSelection],
    ]);
    const query = createCountQuery({ selection: { foxIds: ['f1'], presetIds: ['p1'] } });
    boardQueryRepository.fetchBoardCount.mockResolvedValue(3);

    const fetchResult = await boardQueryFetcher.fetchBoardCount(query, new AbortController().signal);

    expect(boardQueryRepository.fetchBoardCount).toHaveBeenCalledWith(
      query,
      transaction,
      expandedPresetSelection,
    );
    expect(fetchResult.expandedPresetSelection).toEqual(expandedPresetSelection);
  });
});
