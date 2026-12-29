import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { BlockedState, boardFiltersSchema, polygonPointSchema } from '../../src/index';

const getIssues = (schema: ZodType, input: unknown) => {
  const parseResult = schema.safeParse(input);

  return (parseResult.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`);
};

const triangle = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
];

describe('polygonPointSchema', () => {
  it('accepts a point with a serial number', () => {
    expect(polygonPointSchema.parse({ x: -180, y: 90, serialNumber: 3 })).toEqual({
      x: -180,
      y: 90,
      serialNumber: 3,
    });
  });

  it('accepts a point without a serial number and rejects a null one', () => {
    expect(polygonPointSchema.parse({ x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
    expect(getIssues(polygonPointSchema, { x: 1, y: 2, serialNumber: null })).toHaveLength(1);
  });
});

describe('boardFiltersSchema', () => {
  it('keeps the given filters and leaves out the missing ones', () => {
    expect(
      boardFiltersSchema.parse({
        fang: ['bite'],
        groveRankOptions: [1, 2],
        clan: 'north',
        policy: undefined,
      }),
    ).toEqual({ fang: ['bite'], groveRankOptions: [1, 2], clan: 'north' });
  });

  it('turns a list with one true or false value into that value, and any other list into no filter', () => {
    for (const filter of ['isAlternativeOptions', 'hasPartner'] as const) {
      expect(boardFiltersSchema.parse({ [filter]: [true] })).toEqual({ [filter]: true });
      expect(boardFiltersSchema.parse({ [filter]: [false] })).toEqual({ [filter]: false });
      expect(boardFiltersSchema.parse({ [filter]: [true, false] })).toEqual({});
      expect(boardFiltersSchema.parse({ [filter]: [] })).toEqual({});
      expect(getIssues(boardFiltersSchema, { [filter]: true })).toHaveLength(1);
    }
  });

  it('rejects a null filter, which a client must leave out', () => {
    expect(getIssues(boardFiltersSchema, { tangle: null })).toHaveLength(1);
    expect(getIssues(boardFiltersSchema, { remark: null })).toHaveLength(1);
    expect(getIssues(boardFiltersSchema, { policy: null })).toHaveLength(1);
  });

  it('drops an empty searched text', () => {
    expect(boardFiltersSchema.parse({ remark: '', clan: '', mooseCodes: ['', 'A1'] })).toEqual({
      mooseCodes: ['A1'],
    });
  });

  it('keeps an empty list, which normalization removes later', () => {
    expect(boardFiltersSchema.parse({ fang: [] })).toEqual({ fang: [] });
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

    expect(boardFiltersSchema.parse(filters)).toEqual(filters);
  });

  it('rejects null inside a list that has no "no value" option', () => {
    expect(getIssues(boardFiltersSchema, { fang: [null] })).toHaveLength(1);
  });

  it('rejects an unknown blocked state', () => {
    expect(boardFiltersSchema.parse({ isPrevented: Object.values(BlockedState) }).isPrevented).toHaveLength(
      3,
    );
    expect(getIssues(boardFiltersSchema, { isPrevented: ['NOPE'] })).toHaveLength(1);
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
        expect(getIssues(boardFiltersSchema, { latestEventAt })).toEqual([]);
      }
    });

    it('names what each accepted shape means', () => {
      expect(boardFiltersSchema.parse({ latestEventAt: ['true'] }).latestEventAt).toEqual({
        isPresent: true,
      });
      expect(boardFiltersSchema.parse({ latestEventAt: ['false'] }).latestEventAt).toEqual({
        isPresent: false,
      });
      expect(boardFiltersSchema.parse({ latestEventAt: [] })).toEqual({});
      expect(
        boardFiltersSchema.parse({ latestEventAt: ['2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'] })
          .latestEventAt,
      ).toEqual({ from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' });
    });

    it('rejects any other shape', () => {
      for (const latestEventAt of [
        ['yes'],
        ['2026-01-01T00:00:00Z'],
        ['2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z'],
      ]) {
        expect(getIssues(boardFiltersSchema, { latestEventAt })).toEqual([
          "latestEventAt: filters.latestEventAt must be ['true'], ['false'] or two ISO times with an offset",
        ]);
      }
    });
  });

  describe('polygons', () => {
    it('accepts a list of polygons', () => {
      expect(boardFiltersSchema.parse({ polygons: [triangle, triangle] }).polygons).toHaveLength(2);
    });
  });
});
