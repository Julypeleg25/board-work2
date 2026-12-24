import { describe, expect, it } from 'vitest';
import { DEFAULT_SORT } from '../../src/board-query.constants';
import { GroupOption, HerdEnvironment } from '../../src/board-options.constants';
import type { BoardQuery } from '../../src/models/board-query';
import {
  compareValues,
  normalizeBoardCountQuery,
  normalizeBoardFilters,
  normalizeBoardQuery,
  normalizeSelection,
  normalizeSelectionQuery,
  stringifyWithSortedKeys,
} from '../../src/query/query-normalization.utils';

describe('normalizeSelection', () => {
  it('sorts each id list and removes duplicate ids', () => {
    expect(normalizeSelection({ foxIds: ['f2', 'f1', 'f2'], wolfIds: ['w1'] })).toEqual({
      foxIds: ['f1', 'f2'],
      wolfIds: ['w1'],
    });
  });

  it('removes empty id lists and keeps the campaign id, including zero', () => {
    expect(normalizeSelection({ foxIds: [], campaignId: 0 })).toEqual({ campaignId: 0 });
  });

  it('does not change the given selection', () => {
    const selection = { foxIds: ['f2', 'f1'] };

    normalizeSelection(selection);

    expect(selection).toEqual({ foxIds: ['f2', 'f1'] });
  });
});

describe('normalizeBoardFilters', () => {
  it('sorts list filters and removes duplicate values', () => {
    expect(normalizeBoardFilters({ fang: ['b', 'a', 'b'], groveRankOptions: [3, 1, 3] })).toEqual({
      fang: ['a', 'b'],
      groveRankOptions: [1, 3],
    });
  });

  it('removes empty lists and missing values', () => {
    expect(normalizeBoardFilters({ fang: [], clan: undefined, remark: 'note' })).toEqual({ remark: 'note' });
  });

  it('puts the "no value" option first in a list that allows it', () => {
    expect(normalizeBoardFilters({ approvalA: ['b', null, 'a'] })).toEqual({ approvalA: [null, 'a', 'b'] });
  });

  it('keeps the order of the latest-event range, whose order has meaning', () => {
    const latestEventAt = ['2026-02-01T00:00:00Z', '2026-01-01T00:00:00Z'];

    expect(normalizeBoardFilters({ latestEventAt })).toEqual({ latestEventAt });
  });

  it('keeps the order of polygons and their corners, and drops a missing serial number', () => {
    const polygon = [
      { x: 2, y: 2, serialNumber: 5 },
      { x: 1, y: 1, serialNumber: undefined },
      { x: 0, y: 0 },
    ];

    expect(normalizeBoardFilters({ polygons: [polygon] })).toEqual({
      polygons: [
        [
          { x: 2, y: 2, serialNumber: 5 },
          { x: 1, y: 1 },
          { x: 0, y: 0 },
        ],
      ],
    });
  });

  it('keeps false for boolean filters, except "only existing sites" which only filters when true', () => {
    expect(
      normalizeBoardFilters({
        isAlternative: false,
        policy: false,
        hasPartner: false,
        onlyExistingSites: false,
      }),
    ).toEqual({ isAlternative: false, policy: false, hasPartner: false });
    expect(normalizeBoardFilters({ onlyExistingSites: true })).toEqual({ onlyExistingSites: true });
  });

  it('removes the time-critical filter when no filter that activates it is set', () => {
    expect(normalizeBoardFilters({ isTimeCritical: true })).toEqual({});
    expect(normalizeBoardFilters({ isTimeCritical: true, fang: [], mooseCodes: ['A1'] })).toEqual({
      mooseCodes: ['A1'],
    });
  });

  it('keeps the time-critical filter, also when false, next to a filter that activates it', () => {
    expect(normalizeBoardFilters({ isTimeCritical: false, fang: ['bite'] })).toEqual({
      isTimeCritical: false,
      fang: ['bite'],
    });
  });
});

describe('query normalization', () => {
  const query: BoardQuery = {
    herdEnvironment: HerdEnvironment.LIVE,
    selection: { foxIds: ['f2', 'f1'] },
    filters: { fang: ['b', 'a'], tangle: [] },
    groupBy: [GroupOption.FANG, GroupOption.CLAN],
    sort: DEFAULT_SORT,
  };

  it('normalizes the selection of a selection query and leaves out everything else', () => {
    expect(normalizeSelectionQuery(query)).toEqual({
      herdEnvironment: HerdEnvironment.LIVE,
      selection: { foxIds: ['f1', 'f2'] },
    });
  });

  it('normalizes selection and filters of a count query, without grouping and sort', () => {
    expect(normalizeBoardCountQuery(query)).toEqual({
      herdEnvironment: HerdEnvironment.LIVE,
      selection: { foxIds: ['f1', 'f2'] },
      filters: { fang: ['a', 'b'] },
    });
  });

  it('keeps the grouping order of a board query, because it defines the group levels', () => {
    expect(normalizeBoardQuery(query)).toEqual({
      herdEnvironment: HerdEnvironment.LIVE,
      selection: { foxIds: ['f1', 'f2'] },
      filters: { fang: ['a', 'b'] },
      groupBy: [GroupOption.FANG, GroupOption.CLAN],
      sort: DEFAULT_SORT,
    });
  });

  it('returns copies of grouping and sort, not the given objects', () => {
    const normalizedQuery = normalizeBoardQuery(query);

    expect(normalizedQuery.groupBy).not.toBe(query.groupBy);
    expect(normalizedQuery.sort).not.toBe(query.sort);
  });

  it('gives the same result when applied twice', () => {
    const normalizedQuery = normalizeBoardQuery(query);

    expect(normalizeBoardQuery(normalizedQuery)).toEqual(normalizedQuery);
  });
});

describe('compareValues', () => {
  it('orders values by type first: null, booleans, numbers, strings', () => {
    expect(['b', 2, true, null, 'a', 1, false].sort(compareValues)).toEqual([
      null,
      false,
      true,
      1,
      2,
      'a',
      'b',
    ]);
  });

  it('orders numbers by value, not as text', () => {
    expect([10, 9, 100].sort(compareValues)).toEqual([9, 10, 100]);
  });

  it('treats equal values as equal', () => {
    expect(compareValues('a', 'a')).toBe(0);
    expect(compareValues(null, null)).toBe(0);
  });
});

describe('stringifyWithSortedKeys', () => {
  it('gives the same text for objects that differ only in key order, at every depth', () => {
    expect(stringifyWithSortedKeys({ b: 1, a: { d: [{ f: 1, e: 2 }], c: null } })).toBe(
      stringifyWithSortedKeys({ a: { c: null, d: [{ e: 2, f: 1 }] }, b: 1 }),
    );
    expect(stringifyWithSortedKeys({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('keeps the order of list items', () => {
    expect(stringifyWithSortedKeys(['b', 'a'])).toBe('["b","a"]');
  });

  it('leaves out properties without a value, like JSON does', () => {
    expect(stringifyWithSortedKeys({ a: undefined, b: null })).toBe('{"b":null}');
  });

  it('escapes text, so a value cannot imitate another structure', () => {
    expect(stringifyWithSortedKeys({ a: '","b":"x' })).toBe(JSON.stringify({ a: '","b":"x' }));
  });

  it('serializes plain values like JSON does', () => {
    expect(stringifyWithSortedKeys('a')).toBe('"a"');
    expect(stringifyWithSortedKeys(1)).toBe('1');
    expect(stringifyWithSortedKeys(null)).toBe('null');
  });
});
