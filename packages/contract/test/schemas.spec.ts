import { describe, expect, it } from 'vitest';
import {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  filterOptionsQueryInputSchema,
  LIMITS,
  parseInput,
  selectionInputSchema,
  withoutNulls,
} from '../src';

const board = (extra: Record<string, unknown> = {}) => ({
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['1'] },
  groupBy: [],
  ...extra,
});

describe('input schemas', () => {
  it('accepts GraphQL nulls for optional fields', () => {
    const parsed = parseInput(
      boardQueryInputSchema,
      board({ filters: null, sort: null, limit: null, selectionHandle: null }),
    );
    expect(parsed.ok).toBe(true);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['a limit above 10,000', { limit: 10001 }, /limit must be between 1 and 10000/],
    ['a zero limit', { limit: 0 }, /limit must be between 1 and 10000/],
    ['an unknown group option', { groupBy: ['NOPE'] }, /groupBy/],
    ['an over-long text filter', { filters: { clan: 'x'.repeat(201) } }, /filters\.clan is longer than 200/],
    [
      'an over-long search text',
      { filters: { mooseCode: ['x'.repeat(201)] } },
      /mooseCode has a value that is longer than 200/,
    ],
    [
      'a single latestEventAt time',
      { filters: { latestEventAt: ['2026-01-01T00:00:00Z'] } },
      /latestEventAt must be/,
    ],
    [
      'a polygon with two corners',
      {
        filters: {
          polygons: [
            [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          ],
        },
      },
      /at least 3 corners/,
    ],
    [
      'a non-finite coordinate',
      {
        filters: {
          polygons: [
            [
              { x: Infinity, y: 0 },
              { x: 1, y: 1 },
              { x: 2, y: 2 },
            ],
          ],
        },
      },
      /x/,
    ],
    [
      'longitude outside WGS84',
      {
        filters: {
          polygons: [
            [
              { x: 181, y: 0 },
              { x: 1, y: 1 },
              { x: 2, y: 2 },
            ],
          ],
        },
      },
      /x/,
    ],
    [
      'latitude outside WGS84',
      {
        filters: {
          polygons: [
            [
              { x: 0, y: -91 },
              { x: 1, y: 1 },
              { x: 2, y: 2 },
            ],
          ],
        },
      },
      /y/,
    ],
    ['an empty id', { selection: { foxIds: [''] } }, /foxIds/],
  ])('refuses %s', (_name, extra, message) => {
    const parsed = parseInput(boardQueryInputSchema, board(extra));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toMatch(message);
  });

  it('counts ids across selection and filters against the per-query budget', () => {
    const many = Array.from({ length: Math.floor(LIMITS.maxIdsPerQuery / 2) + 1 }, (_, i) => String(i));
    const parsed = parseInput(
      boardQueryInputSchema,
      board({ selection: { foxIds: many }, filters: { wolfFilter: many } }),
    );
    expect(parsed).toEqual({ ok: false, message: `a query may carry at most ${LIMITS.maxIdsPerQuery} ids` });
    expect(
      parseInput(boardCountQueryInputSchema, {
        herdEnvironment: 'LOCAL',
        selection: { foxIds: many },
        filters: { wolfFilter: many },
      }).ok,
    ).toBe(false);
  });

  it('caps a standalone selection and a single id list', () => {
    const tooLong = Array.from({ length: LIMITS.maxIdsPerList + 1 }, (_, i) => String(i));
    expect(parseInput(selectionInputSchema, { foxIds: tooLong }).ok).toBe(false);
    expect(parseInput(filterOptionsQueryInputSchema, { herdEnvironment: 'LOCAL', selectionHandle: 'h' }).ok).toBe(
      true,
    );
    expect(parseInput(filterOptionsQueryInputSchema, { herdEnvironment: 'NOWHERE', selectionHandle: 'h' }).ok).toBe(
      false,
    );
  });

  it('drops null and undefined fields one level deep', () => {
    expect(withoutNulls({ a: 1, b: null, c: undefined, d: [null] })).toEqual({ a: 1, d: [null] });
  });
});
