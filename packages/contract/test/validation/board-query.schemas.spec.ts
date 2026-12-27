import { describe, expect, it } from 'vitest';
import { BlockedState, DEFAULT_SORT } from '../../src/board-query.constants';
import { GroupOption, HerdEnvironment, HerdMode } from '../../src/board-options.constants';
import {
  boardQuerySchema,
  eagleBankInputSchema,
  filtersSchema,
  idSchema,
  polygonPointSchema,
  selectionQuerySchema,
  selectionSchema,
  sortSchema,
} from '../../src/validation/board-query.schemas';
import { LIMITS, MAX_SOURCE_ID_CHARACTERS } from '../../src/validation/validation.constants';

const getIssues = (schema: { safeParse(input: unknown): unknown }, input: unknown) => {
  const parseResult = schema.safeParse(input) as {
    success: boolean;
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  };

  return (parseResult.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`);
};

const triangle = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
];

describe('idSchema', () => {
  it('accepts an id up to the maximum length', () => {
    const longestId = 'a'.repeat(MAX_SOURCE_ID_CHARACTERS);

    expect(idSchema.parse(longestId)).toBe(longestId);
  });

  it('rejects an empty id and an id over the maximum length', () => {
    expect(getIssues(idSchema, '')).toEqual([': source identifiers must not be empty']);
    expect(getIssues(idSchema, 'a'.repeat(MAX_SOURCE_ID_CHARACTERS + 1))).toEqual([
      `: source identifiers are longer than ${MAX_SOURCE_ID_CHARACTERS} characters`,
    ]);
  });
});

describe('selectionSchema', () => {
  it('keeps the given id lists and the campaign id', () => {
    expect(selectionSchema.parse({ foxIds: ['f1'], eagleIds: ['101', '102'], campaignId: 7 })).toEqual({
      foxIds: ['f1'],
      eagleIds: ['101', '102'],
      campaignId: 7,
    });
  });

  it('drops null and missing fields, so they never reach a query', () => {
    expect(selectionSchema.parse({ foxIds: ['f1'], owlIds: null, campaignId: null })).toEqual({
      foxIds: ['f1'],
    });
    expect(selectionSchema.parse({})).toEqual({});
  });

  it('rejects an empty id inside a list, naming the list and position', () => {
    expect(getIssues(selectionSchema, { wolfIds: ['w1', ''] })).toEqual([
      'wolfIds.1: source identifiers must not be empty',
    ]);
  });

  it('rejects a campaign id that is not a PostgreSQL integer', () => {
    expect(getIssues(selectionSchema, { campaignId: 1.5 })).toHaveLength(1);
    expect(getIssues(selectionSchema, { campaignId: 2_147_483_648 })).toHaveLength(1);
    expect(getIssues(selectionSchema, { campaignId: 2_147_483_647 })).toEqual([]);
  });
});

describe('selectionQuerySchema', () => {
  it('accepts every herd environment and every herd mode as the environment', () => {
    for (const herdEnvironment of [...Object.values(HerdEnvironment), ...Object.values(HerdMode)]) {
      expect(selectionQuerySchema.parse({ herdEnvironment, selection: {} })).toEqual({
        herdEnvironment,
        selection: {},
      });
    }
  });

  it('rejects an unknown environment and a missing selection', () => {
    expect(getIssues(selectionQuerySchema, { herdEnvironment: 'NOPE', selection: {} })).toHaveLength(1);
    expect(getIssues(selectionQuerySchema, { herdEnvironment: HerdEnvironment.LIVE })).toHaveLength(1);
  });
});

describe('eagleBankInputSchema', () => {
  it('keeps only the selection fields, without the herd mode', () => {
    expect(
      eagleBankInputSchema.parse({ herdMode: HerdMode.ACTIVE, foxIds: ['f1'], owlIds: null, hawkIds: [] }),
    ).toEqual({ foxIds: ['f1'], hawkIds: [] });
  });

  it('accepts elephant ids but does not select by them', () => {
    expect(eagleBankInputSchema.parse({ herdMode: HerdMode.ACTIVE, elephantIds: ['el1'] })).toEqual({});
  });

  it('requires a herd mode, and does not accept a herd environment in its place', () => {
    expect(getIssues(eagleBankInputSchema, { foxIds: ['f1'] })).toHaveLength(1);
    expect(getIssues(eagleBankInputSchema, { herdMode: HerdEnvironment.LIVE })).toHaveLength(1);
  });
});

describe('polygonPointSchema', () => {
  it('accepts a point inside the longitude and latitude range', () => {
    expect(polygonPointSchema.parse({ x: -180, y: 90, serialNumber: 3 })).toEqual({
      x: -180,
      y: 90,
      serialNumber: 3,
    });
  });

  it('turns a null serial number into a missing one', () => {
    expect(polygonPointSchema.parse({ x: 1, y: 2, serialNumber: null })).toEqual({
      x: 1,
      y: 2,
      serialNumber: undefined,
    });
  });

  it('rejects a point outside the range or with a non-finite coordinate', () => {
    expect(getIssues(polygonPointSchema, { x: 180.1, y: 0 })).toHaveLength(1);
    expect(getIssues(polygonPointSchema, { x: 0, y: -90.1 })).toHaveLength(1);
    expect(getIssues(polygonPointSchema, { x: Number.POSITIVE_INFINITY, y: 0 })).toHaveLength(1);
  });
});

describe('filtersSchema', () => {
  it('keeps the given filters and drops null and missing ones', () => {
    expect(
      filtersSchema.parse({
        fang: ['bite'],
        groveRankOptions: [1, 2],
        isAlternative: false,
        clan: 'north',
        tangle: null,
        remark: null,
        policy: undefined,
      }),
    ).toEqual({ fang: ['bite'], groveRankOptions: [1, 2], isAlternative: false, clan: 'north' });
  });

  it('drops an empty searched text', () => {
    expect(filtersSchema.parse({ remark: '', clan: '', mooseCodes: ['', 'A1'] })).toEqual({
      mooseCodes: ['A1'],
    });
  });

  it('keeps an empty list, which normalization removes later', () => {
    expect(filtersSchema.parse({ fang: [] })).toEqual({ fang: [] });
  });

  it('accepts null inside the approval, method and status lists, to filter for "no value"', () => {
    const filters = {
      approvalA: ['yes', null],
      approvalB: [null],
      approvalC: [null],
      method: [null],
      coordinationStatus: [null],
      huntStatus: [null],
    };

    expect(filtersSchema.parse(filters)).toEqual(filters);
  });

  it('rejects null inside a list that has no "no value" option', () => {
    expect(getIssues(filtersSchema, { fang: [null] })).toHaveLength(1);
  });

  it('rejects text over the maximum length, in a single value and inside a list', () => {
    const tooLong = 'x'.repeat(LIMITS.maxTextLength + 1);

    expect(getIssues(filtersSchema, { clan: tooLong })).toEqual([
      `clan: filters.clan is longer than ${LIMITS.maxTextLength} characters`,
    ]);
    expect(getIssues(filtersSchema, { mooseCodes: ['ok', tooLong] })).toEqual([
      `mooseCodes.1: filters.mooseCodes has a value that is longer than ${LIMITS.maxTextLength} characters`,
    ]);
    expect(getIssues(filtersSchema, { clan: 'x'.repeat(LIMITS.maxTextLength) })).toEqual([]);
  });

  it('rejects an unknown blocked state', () => {
    expect(filtersSchema.parse({ isPrevented: Object.values(BlockedState) }).isPrevented).toHaveLength(3);
    expect(getIssues(filtersSchema, { isPrevented: ['NOPE'] })).toHaveLength(1);
  });

  describe('latestEventAt', () => {
    it("accepts ['true'], ['false'], an empty list and two ISO times with an offset", () => {
      for (const latestEventAt of [
        ['true'],
        ['false'],
        [],
        ['2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'],
        ['2026-01-01T00:00+02:00', '2026-02-01T10:30:15.123-0500'],
      ]) {
        expect(getIssues(filtersSchema, { latestEventAt })).toEqual([]);
      }
    });

    it('names what each accepted shape means', () => {
      expect(filtersSchema.parse({ latestEventAt: ['true'] }).latestEventAt).toEqual({ isPresent: true });
      expect(filtersSchema.parse({ latestEventAt: ['false'] }).latestEventAt).toEqual({ isPresent: false });
      expect(filtersSchema.parse({ latestEventAt: [] })).toEqual({});
      expect(
        filtersSchema.parse({ latestEventAt: ['2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'] })
          .latestEventAt,
      ).toEqual({ from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' });
    });

    it('rejects any other shape', () => {
      for (const latestEventAt of [
        ['yes'],
        ['2026-01-01T00:00:00Z'],
        ['2026-01-01T00:00:00', '2026-02-01T00:00:00'],
        ['2026-01-01', '2026-02-01'],
        ['true', 'false'],
        ['2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z'],
      ]) {
        expect(getIssues(filtersSchema, { latestEventAt })).toEqual([
          "latestEventAt: filters.latestEventAt must be ['true'], ['false'] or two ISO times with an offset",
        ]);
      }
    });
  });

  describe('polygons', () => {
    it('accepts polygons with at least three corners', () => {
      expect(filtersSchema.parse({ polygons: [triangle, triangle] }).polygons).toHaveLength(2);
    });

    it('rejects a polygon with fewer than three corners', () => {
      expect(getIssues(filtersSchema, { polygons: [triangle.slice(0, 2)] })).toEqual([
        'polygons.0: every polygon needs at least 3 corners',
      ]);
    });

    it('rejects more polygons than the limit', () => {
      const polygons = Array.from({ length: LIMITS.maxPolygons + 1 }, () => triangle);

      expect(getIssues(filtersSchema, { polygons })).toEqual([
        `polygons: filters.polygons has more than ${LIMITS.maxPolygons} polygons`,
      ]);
      expect(getIssues(filtersSchema, { polygons: polygons.slice(1) })).toEqual([]);
    });

    it('rejects more corners in total than the limit', () => {
      const corners = Array.from({ length: LIMITS.maxPolygonCorners / 2 }, () => ({ x: 0, y: 0 }));

      expect(getIssues(filtersSchema, { polygons: [corners, corners] })).toEqual([]);
      expect(getIssues(filtersSchema, { polygons: [corners, [...corners, { x: 0, y: 0 }]] })).toEqual([
        `polygons: filters.polygons has more than ${LIMITS.maxPolygonCorners} corners`,
      ]);
    });
  });
});

describe('sortSchema', () => {
  it('accepts the default sort and rejects unknown fields and directions', () => {
    expect(sortSchema.parse(DEFAULT_SORT)).toEqual(DEFAULT_SORT);
    expect(getIssues(sortSchema, { field: 'NOPE', direction: 'ASC' })).toHaveLength(1);
    expect(getIssues(sortSchema, { field: 'EAGLE_ID', direction: 'UP' })).toHaveLength(1);
  });
});

describe('boardQuerySchema', () => {
  const boardQuery = {
    herdEnvironment: HerdEnvironment.LIVE,
    selection: { foxIds: ['f1'] },
    filters: {},
    groupBy: [GroupOption.FANG, GroupOption.CLAN],
    sort: DEFAULT_SORT,
  };

  it('accepts a complete board query', () => {
    expect(boardQuerySchema.parse(boardQuery)).toEqual(boardQuery);
  });

  it('accepts every group option', () => {
    expect(getIssues(boardQuerySchema, { ...boardQuery, groupBy: Object.values(GroupOption) })).toEqual([]);
  });

  it('rejects a repeated or unknown group option', () => {
    expect(
      getIssues(boardQuerySchema, { ...boardQuery, groupBy: [GroupOption.FANG, GroupOption.FANG] }),
    ).toEqual(['groupBy: groupBy must not repeat a grouping dimension']);
    expect(getIssues(boardQuerySchema, { ...boardQuery, groupBy: ['NOPE'] })).toHaveLength(1);
  });

  it('requires filters, groupBy and sort', () => {
    const { herdEnvironment, selection } = boardQuery;

    expect(
      getIssues(boardQuerySchema, { herdEnvironment, selection }).map((issue) => issue.split(':')[0]),
    ).toEqual(['filters', 'groupBy', 'sort']);
  });
});
