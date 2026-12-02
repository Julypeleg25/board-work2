import { describe, expect, it } from 'vitest';
import { boardQueryInputSchema, boardResultSchema, MAX_BOARD_ITEMS } from '../src';

const partial = () => ({
  total: 7,
  limit: 2,
  truncated: true,
  eagleIds: [],
  rootGroupIds: ['a'],
  groups: {
    a: {
      id: 'a',
      parentId: '',
      depth: 0,
      option: 'CLAN',
      key: 'a',
      eagleCount: 2,
      fullEagleCount: 4,
      eagleIds: ['1', '2'],
      childIds: [],
    },
  },
});

describe('Part 11 population boundaries', () => {
  it.each([0, MAX_BOARD_ITEMS, MAX_BOARD_ITEMS + 1])('validates the shared query ceiling at %i', (limit) => {
    expect(
      boardQueryInputSchema.safeParse({
        herdEnvironment: 'LOCAL',
        selection: { eagleIds: ['1'] },
        groupBy: [],
        limit,
      }).success,
    ).toBe(limit === MAX_BOARD_ITEMS);
  });
  it('requires exact full counts and accepts a partially included leaf', () => {
    expect(boardResultSchema.safeParse(partial()).success).toBe(true);
    for (const fullEagleCount of [undefined, null, -1, 1, 8, 2.5]) {
      const result = partial();
      expect(
        boardResultSchema.safeParse({ ...result, groups: { a: { ...result.groups.a, fullEagleCount } } })
          .success,
      ).toBe(false);
    }
  });
});
