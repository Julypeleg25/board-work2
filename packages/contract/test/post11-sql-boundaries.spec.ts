import { describe, expect, it } from 'vitest';
import { boardQueryInputSchema, qualifiedTable } from '../src';

const board = (filters: Record<string, unknown> = {}, campaignId = 0) => ({
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['1'], campaignId },
  groupBy: [],
  filters,
});

describe('SQL scalar input boundaries', () => {
  it.each(['2026-02-30T00:00:00Z', '1900-02-29T00:00:00Z', '2026-04-31T00:00:00Z', '0000-01-01T00:00:00Z'])(
    'rejects the impossible PostgreSQL calendar date %s',
    (time) => {
      expect(
        boardQueryInputSchema.safeParse(board({ latestEventAt: [time, '2026-12-31T00:00:00Z'] })).success,
      ).toBe(false);
    },
  );
  it.each([
    '2024-02-29T00:00:00Z',
    '2000-02-29T00:00:00Z',
    '0004-02-29T00:00:00Z',
    '2026-01-01T10:30Z',
    '2026-01-01T10:30:01+0300',
    '2026-01-01T10:30:01+03:00',
  ])('preserves the supported timestamp representation %s', (time) => {
    expect(boardQueryInputSchema.safeParse(board({ latestEventAt: [time, time] })).success).toBe(true);
  });
  it.each([-2_147_483_649, 2_147_483_648, Number.MAX_SAFE_INTEGER + 1])(
    'rejects int4 overflow %s before SQL',
    (value) => {
      expect(boardQueryInputSchema.safeParse(board({}, value)).success).toBe(false);
      expect(boardQueryInputSchema.safeParse(board({ groveRankOptions: [value] })).success).toBe(false);
      expect(boardQueryInputSchema.safeParse(board({ reserveRank: [value] })).success).toBe(false);
    },
  );
  it.each([-2_147_483_648, 0, 2_147_483_647])('preserves the representable int4 value %s', (value) => {
    expect(
      boardQueryInputSchema.safeParse(board({ groveRankOptions: [value], reserveRank: [value] }, value))
        .success,
    ).toBe(true);
  });
  it('quotes case-sensitive source identifiers', () => {
    expect(qualifiedTable('eaglePolicy')).toBe('herd."eaglePolicy"');
    expect(qualifiedTable('eagleScore')).toBe('herd."eagleScore"');
    expect(qualifiedTable('hornet')).toBe('zoo."hornet"');
  });
  it('normalizes a GraphQL-null corner serial number to the declared optional number contract', () => {
    const parsed = boardQueryInputSchema.parse(
      board({
        polygons: [
          [
            { x: 0, y: 0, serialNumber: null },
            { x: 1, y: 0 },
            { x: 0, y: 1 },
          ],
        ],
      }),
    );
    expect(parsed.filters?.polygons?.[0][0].serialNumber).toBeUndefined();
  });
});
