import { describe, expect, it } from 'vitest';
import {
  eagleFetchInputSchema,
  eagleViewBatchSchema,
  eagleViewChangesSchema,
  interestAckSchema,
  filterOptionsQueryInputSchema,
  selectionInputSchema,
  LIMITS,
} from '../src';
describe('Part 6 wire boundaries', () => {
  it('applies the same aggregate budget to options and defineSelection', () => {
    const ids = Array.from({ length: LIMITS.maxIdsPerQuery / 2 }, (_, i) => String(i));
    const selection = { foxIds: ids, wolfIds: ids };
    expect(filterOptionsQueryInputSchema.safeParse({ herdEnvironment: 'LOCAL', selection }).success).toBe(true);
    const over = { ...selection, eagleIds: ['1'] };
    expect(selectionInputSchema.safeParse(over).success).toBe(false);
    expect(filterOptionsQueryInputSchema.safeParse({ herdEnvironment: 'LOCAL', selection: over }).success).toBe(
      false,
    );
  });
  it('bounds fetch IDs and validates each ID and view', () => {
    expect(eagleFetchInputSchema.safeParse({ ids: Array(200).fill('1'), view: 'ROW' }).success).toBe(true);
    for (const input of [
      { ids: Array(201).fill('1'), view: 'ROW' },
      { ids: ['x'.repeat(256)], view: 'ROW' },
      { ids: [''], view: 'ROW' },
      { ids: ['1'], view: 'NOPE' },
    ])
      expect(eagleFetchInputSchema.safeParse(input).success).toBe(false);
  });
  it('rejects malformed envelopes, tokens and acknowledgement counts', () => {
    expect(
      eagleViewBatchSchema.safeParse([
        {
          eagleId: '1',
          view: 'MAP',
          token: 't',
          data: {
            longitude: null,
            latitude: null,
            huntStatus: null,
            tetherStatus: null,
            isTimeCritical: null,
          },
        },
      ]).success,
    ).toBe(true);
    expect(
      eagleViewBatchSchema.safeParse([{ eagleId: '1', view: 'MAP', token: 't', data: null }]).success,
    ).toBe(false);
    expect(eagleViewChangesSchema.safeParse([{ eagleId: '1', view: 'MAP', token: null }]).success).toBe(true);
    expect(eagleViewChangesSchema.safeParse([{ eagleId: '1', view: 'MAP', token: 5 }]).success).toBe(false);
    expect(interestAckSchema.safeParse({ watched: -1 }).success).toBe(false);
    expect(interestAckSchema.safeParse({ watched: '1' }).success).toBe(false);
  });
});
