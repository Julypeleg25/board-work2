import { describe, expect, it } from 'vitest';
import { BlockedState, DEFAULT_SORT } from '../../src/board-query.constants';
import { GroupOption, HerdEnvironment, SortDirection, SortOption } from '../../src/board-options.constants';
import type { BoardQuery, Filters, Selection } from '../../src/models/board-query';
import {
  countQueryOf,
  hasSelectionFields,
  isTimeCriticalFilterActive,
} from '../../src/query/board-query.utils';
import { boardCountCacheKey, boardQueryCacheKey, getFilterOptionsKey } from '../../src/query/query-key.utils';

const boardQuery: BoardQuery = {
  herdEnvironment: HerdEnvironment.LIVE,
  selection: { foxIds: ['f1', 'f2'] },
  filters: { fang: ['a', 'b'] },
  groupBy: [GroupOption.FANG],
  sort: DEFAULT_SORT,
};

describe('hasSelectionFields', () => {
  it('is true when any id list has an id', () => {
    const selections: Selection[] = [
      { foxIds: ['1'] },
      { owlIds: ['1'] },
      { boarIds: ['1'] },
      { presetIds: ['1'] },
      { wolfIds: ['1'] },
      { hawkIds: ['1'] },
      { eagleIds: ['1'] },
      { elephantIds: ['1'] },
    ];

    for (const selection of selections) expect(hasSelectionFields(selection)).toBe(true);
  });

  it('is false for an empty selection and for empty id lists', () => {
    expect(hasSelectionFields({})).toBe(false);
    expect(hasSelectionFields({ foxIds: [], eagleIds: [] })).toBe(false);
  });

  it('is false for a campaign id alone, which narrows a selection but does not make one', () => {
    expect(hasSelectionFields({ campaignId: 7 })).toBe(false);
  });
});

describe('isTimeCriticalFilterActive', () => {
  it('is false when the time-critical filter is not set', () => {
    expect(isTimeCriticalFilterActive({ fang: ['bite'] })).toBe(false);
  });

  it('is false when it is the only filter', () => {
    expect(isTimeCriticalFilterActive({ isTimeCritical: true })).toBe(false);
  });

  it('is true, for true and for false, next to each filter that activates it', () => {
    const activatingFilters: Filters[] = [
      { roleAndStep: ['a'] },
      { groveRankOptions: [1] },
      { isGrazingOptions: [true] },
      { isAlternative: false },
      { tetherStatus: ['a'] },
      { chosenWolvesStatus: ['a'] },
      { otterId: ['a'] },
      { reserveRank: [1] },
      { hornet: ['a'] },
      { isPrevented: [BlockedState.BLOCKED] },
      { latestEventAt: { isPresent: true } },
      { fang: ['a'] },
      { tangle: ['a'] },
      { tangleReason: ['a'] },
      { policy: false },
      { remark: 'a' },
      { clan: 'a' },
    ];

    for (const filters of activatingFilters) {
      expect(isTimeCriticalFilterActive({ ...filters, isTimeCritical: true })).toBe(true);
      expect(isTimeCriticalFilterActive({ ...filters, isTimeCritical: false })).toBe(true);
    }
  });

  it('is false next to filters that do not activate it, and next to empty lists', () => {
    const otherFilters: Filters[] = [
      { mooseCodes: ['a'] },
      { hasPartner: true },
      { onlyExistingSites: true },
      { approvalA: ['a'] },
      { method: ['a'] },
      { huntStatus: ['a'] },
      { wolfFilter: ['a'] },
      { hawkFilter: ['a'] },
      { boarFilter: ['a'] },
      { fang: [] },
    ];

    for (const filters of otherFilters) {
      expect(isTimeCriticalFilterActive({ ...filters, isTimeCritical: true })).toBe(false);
    }
  });
});

describe('countQueryOf', () => {
  it('keeps what decides which eagles match, and drops grouping and sort', () => {
    expect(countQueryOf(boardQuery)).toEqual({
      herdEnvironment: boardQuery.herdEnvironment,
      selection: boardQuery.selection,
      filters: boardQuery.filters,
    });
  });
});

describe('query cache keys', () => {
  it('gives equal board queries the same key, whatever the order of ids, values and fields', () => {
    const reorderedQuery: BoardQuery = {
      sort: { direction: SortDirection.ASC, field: SortOption.EAGLE_ID },
      groupBy: [GroupOption.FANG],
      filters: { tangle: [], fang: ['b', 'a', 'a'] },
      selection: { foxIds: ['f2', 'f1'], wolfIds: [] },
      herdEnvironment: HerdEnvironment.LIVE,
    };

    expect(boardQueryCacheKey(reorderedQuery)).toBe(boardQueryCacheKey(boardQuery));
  });

  it('gives board queries that differ in environment, selection, filters, grouping or sort different keys', () => {
    const differentQueries: BoardQuery[] = [
      { ...boardQuery, herdEnvironment: HerdEnvironment.PRACTICE },
      { ...boardQuery, selection: { foxIds: ['f1'] } },
      { ...boardQuery, filters: { fang: ['a'] } },
      { ...boardQuery, groupBy: [] },
      { ...boardQuery, groupBy: [GroupOption.FANG, GroupOption.CLAN] },
      { ...boardQuery, sort: { field: SortOption.EAGLE_ID, direction: SortDirection.DESC } },
    ];
    const keys = new Set([boardQuery, ...differentQueries].map(boardQueryCacheKey));

    expect(keys.size).toBe(differentQueries.length + 1);
  });

  it('gives a different key when the grouping order differs', () => {
    expect(boardQueryCacheKey({ ...boardQuery, groupBy: [GroupOption.FANG, GroupOption.CLAN] })).not.toBe(
      boardQueryCacheKey({ ...boardQuery, groupBy: [GroupOption.CLAN, GroupOption.FANG] }),
    );
  });

  it('gives board queries that differ only in grouping or sort the same count key', () => {
    const regroupedQuery: BoardQuery = {
      ...boardQuery,
      groupBy: [GroupOption.CLAN],
      sort: { field: SortOption.MOOSE_CODE, direction: SortDirection.DESC },
    };

    expect(boardCountCacheKey(regroupedQuery)).toBe(boardCountCacheKey(boardQuery));
    expect(boardCountCacheKey({ ...boardQuery, filters: {} })).not.toBe(boardCountCacheKey(boardQuery));
  });

  it('gives queries that differ only in filters the same filter-options key', () => {
    expect(getFilterOptionsKey({ ...boardQuery, filters: {} } as BoardQuery)).toBe(
      getFilterOptionsKey(boardQuery),
    );
    expect(getFilterOptionsKey({ ...boardQuery, selection: { foxIds: ['f1'] } })).not.toBe(
      getFilterOptionsKey(boardQuery),
    );
  });
});
