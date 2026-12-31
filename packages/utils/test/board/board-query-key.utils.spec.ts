import { describe, expect, it } from 'vitest';
import { type BoardQuery, CharacterType, GroupOption, SortDirection, SortOption } from '@herd/models';
import { getBoardCountQueryKey, getBoardQueryKey, getBoardFilterOptionsQueryKey } from '../../src/index';

const EAGLE_ID_SORT = { field: SortOption.EAGLE_ID, direction: SortDirection.ASC };

const boardQuery: BoardQuery = {
  characterType: CharacterType.OPERATIONAL,
  selection: { foxIds: ['f1', 'f2'] },
  filters: { fang: ['a', 'b'] },
  groupBy: [GroupOption.FANG],
  sort: EAGLE_ID_SORT,
};

describe('query cache keys', () => {
  it('gives equal board queries the same key, whatever the order of ids, values and fields', () => {
    const reorderedQuery: BoardQuery = {
      sort: { direction: SortDirection.ASC, field: SortOption.EAGLE_ID },
      groupBy: [GroupOption.FANG],
      filters: { tangle: [], fang: ['b', 'a', 'a'] },
      characterType: CharacterType.OPERATIONAL,
      selection: { foxIds: ['f2', 'f1'], wolfIds: [] },
    };

    expect(getBoardQueryKey(reorderedQuery)).toBe(getBoardQueryKey(boardQuery));
  });

  it('gives board queries that differ in selection, filters, grouping or sort different keys', () => {
    const differentQueries: BoardQuery[] = [
      { ...boardQuery, selection: { foxIds: ['f1'] } },
      { ...boardQuery, filters: { fang: ['a'] } },
      { ...boardQuery, groupBy: [] },
      { ...boardQuery, groupBy: [GroupOption.FANG, GroupOption.CLAN] },
      { ...boardQuery, sort: { field: SortOption.EAGLE_ID, direction: SortDirection.DESC } },
    ];
    const keys = new Set([boardQuery, ...differentQueries].map(getBoardQueryKey));

    expect(keys.size).toBe(differentQueries.length + 1);
  });

  it('gives every character type its own board, count and filter-options key', () => {
    const queries = Object.values(CharacterType).map((characterType) => ({ ...boardQuery, characterType }));

    for (const getQueryKey of [getBoardQueryKey, getBoardCountQueryKey, getBoardFilterOptionsQueryKey]) {
      expect(new Set(queries.map(getQueryKey)).size).toBe(queries.length);
    }
  });

  it('keeps the character type in the key of a text search within supplied eagle ids', () => {
    const searches = Object.values(CharacterType).map((characterType) => ({
      ...boardQuery,
      characterType,
      selection: { eagleIds: ['e1', 'e2'] },
      filters: { mooseCodes: ['ab'] },
    }));

    for (const getQueryKey of [getBoardQueryKey, getBoardCountQueryKey]) {
      expect(new Set(searches.map(getQueryKey)).size).toBe(searches.length);
    }
  });

  it('gives a different key when the grouping order differs', () => {
    expect(getBoardQueryKey({ ...boardQuery, groupBy: [GroupOption.FANG, GroupOption.CLAN] })).not.toBe(
      getBoardQueryKey({ ...boardQuery, groupBy: [GroupOption.CLAN, GroupOption.FANG] }),
    );
  });

  it('gives board queries that differ only in grouping or sort the same count key', () => {
    const regroupedQuery: BoardQuery = {
      ...boardQuery,
      groupBy: [GroupOption.CLAN],
      sort: { field: SortOption.MOOSE_CODE, direction: SortDirection.DESC },
    };

    expect(getBoardCountQueryKey(regroupedQuery)).toBe(getBoardCountQueryKey(boardQuery));
    expect(getBoardCountQueryKey({ ...boardQuery, filters: {} })).not.toBe(getBoardCountQueryKey(boardQuery));
  });

  it('gives queries that differ only in filters the same filter-options key', () => {
    expect(getBoardFilterOptionsQueryKey({ ...boardQuery, filters: {} } as BoardQuery)).toBe(
      getBoardFilterOptionsQueryKey(boardQuery),
    );
    expect(getBoardFilterOptionsQueryKey({ ...boardQuery, selection: { foxIds: ['f1'] } })).not.toBe(
      getBoardFilterOptionsQueryKey(boardQuery),
    );
  });
});
