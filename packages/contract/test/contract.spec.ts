import { describe, expect, it } from 'vitest';
import {
  analyzeSelection,
  BoardQuery,
  normalizeBoardQuery,
  compareValues,
  boardQueryCacheKey,
  stableStringify,
  filtersSchema,
  withoutNulls,
} from '../src';

const baseQuery: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['f2', 'f1', 'f2'] },
  filters: { fang: ['b', 'a'], clan: ' meadow', huntStatus: [] },
  groupBy: ['FOX_NAME', 'WOLF', 'FOX_NAME'],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 5000,
};

describe('normalizeBoardQuery', () => {
  it('rejects unsupported primitives and sparse members instead of producing colliding fingerprints', () => {
    for (const value of [undefined, Symbol('unsupported'), () => undefined, [undefined], Array(1)]) {
      expect(() => stableStringify(value)).toThrow(TypeError);
    }
    expect(stableStringify([])).toBe('[]');
    expect(stableStringify([null])).toBe('[null]');
    expect(stableStringify({ missing: undefined, zero: 0, flag: false })).toBe('{"flag":false,"zero":0}');
  });

  it('sorts and de-duplicates ids, drops empty lists, and keeps text exactly (the source LIKE uses it as given)', () => {
    const canonical = normalizeBoardQuery(baseQuery);
    expect(canonical.selection).toEqual({ foxIds: ['f1', 'f2'] });
    expect(canonical.filters).toEqual({ fang: ['a', 'b'], clan: ' meadow' });
  });

  it('keeps polygon corners and a time range in the order given', () => {
    const polygons = [
      [
        { x: 2, y: 0 },
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    ];
    const latestEventAt = ['2026-12-01', '2026-01-01'];
    expect(normalizeBoardQuery({ ...baseQuery, filters: { polygons, latestEventAt } }).filters).toEqual({
      polygons,
      latestEventAt,
    });
  });

  it('keeps the group-by order and removes repeated options', () => {
    expect(normalizeBoardQuery(baseQuery).groupBy).toEqual(['FOX_NAME', 'WOLF']);
  });

  it('gives equal fingerprints to equal intent and different ones to different group order', () => {
    const reordered: BoardQuery = {
      ...baseQuery,
      selection: { foxIds: ['f1', 'f2'] },
      filters: { clan: ' meadow', fang: ['a', 'b'] },
    };
    expect(boardQueryCacheKey(reordered)).toBe(boardQueryCacheKey(baseQuery));
    expect(boardQueryCacheKey({ ...baseQuery, groupBy: ['WOLF', 'FOX_NAME'] })).not.toBe(
      boardQueryCacheKey(baseQuery),
    );
  });
});

describe('stableStringify', () => {
  it('sorts keys at every level and skips undefined', () => {
    expect(stableStringify({ b: 1, a: { d: undefined, c: [2, 1] } })).toBe('{"a":{"c":[2,1]},"b":1}');
  });
});

describe('analyzeSelection', () => {
  const cases: Array<[string, Parameters<typeof analyzeSelection>[0], boolean]> = [
    ['nothing', {}, false],
    ['empty lists', { foxIds: [], wolfIds: [] }, false],
    ['campaign alone', { campaignId: 7 }, false],
    ['preset family', { presetIds: ['p'] }, true],
    ['campaign family', { hawkIds: ['h'] }, true],
    ['eagle ids only', { eagleIds: ['e'] }, true],
    ['elephants only', { elephantIds: ['el'] }, true],
  ];

  it.each(cases)('%s', (_name, selection, expected) => {
    expect(analyzeSelection(selection).hasSelection).toBe(expected);
  });

  it('reports each part separately', () => {
    expect(analyzeSelection({ foxIds: ['f'], wolfIds: ['w'], elephantIds: ['el'], campaignId: 3 })).toEqual({
      hasSelection: true,
      hasHqFamily: true,
      hasCampaignFamily: true,
      hasEagleIds: false,
      hasElephantIds: true,
      hasCampaign: true,
    });
  });
});

describe('canonical order (DATA-06)', () => {
  it('orders values the same on every host, without collapsing null and "null"', () => {
    const values = ['b', null, 'null', 'B', 'a', 'é', 'e'];
    expect([...values].sort(compareValues)).toEqual([null, 'B', 'a', 'b', 'e', 'null', 'é']);
  });

  it('gives queries that differ only in value order or a null serialNumber one fingerprint', () => {
    const corner = (x: number, serialNumber?: number | null) => ({ x, y: 1, serialNumber });
    const a: BoardQuery = {
      ...baseQuery,
      filters: withoutNulls(
        filtersSchema.parse({
          huntStatus: ['B', null, 'a'],
          polygons: [[corner(1, null), corner(2), corner(3)]],
        }),
      ),
    };
    const b: BoardQuery = {
      ...baseQuery,
      filters: withoutNulls(
        filtersSchema.parse({ huntStatus: [null, 'a', 'B'], polygons: [[corner(1), corner(2), corner(3)]] }),
      ),
    };
    expect(boardQueryCacheKey(a)).toBe(boardQueryCacheKey(b));
  });
});
