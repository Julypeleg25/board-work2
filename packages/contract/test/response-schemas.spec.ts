import { describe, expect, it } from 'vitest';
import { boardResultSchema, filterOptionsSchema, streamVersionSchema } from '../src/response-schemas';
import { emptyBoardResult } from '../src/board-result';
import { emptyFilterOptions } from '../src/filter-options';

describe('response trust boundaries', () => {
  it('accepts combined Unicode labels with URI-escaped paths beyond the former per-path ceiling', () => {
    const label = Array.from({ length: 100 }, (_, index) => `${'\u754c'.repeat(40)}${index}`).join(', ');
    const id = `WOLF=${encodeURIComponent(label)}`;
    expect(id.length).toBeGreaterThan(32_000);
    const result = {
      total: 1,
      limit: 10000,
      truncated: false,
      eagleIds: [],
      rootGroupIds: [id],
      groups: {
        [id]: {
          id,
          parentId: '',
          depth: 0,
          option: 'WOLF',
          key: label,
          eagleCount: 1,
          fullEagleCount: 1,
          childIds: [],
          eagleIds: ['101'],
        },
      },
    };
    expect(boardResultSchema.safeParse(JSON.parse(JSON.stringify(result))).success).toBe(true);
  });

  it('rejects malformed group elements, ID lists and non-finite counts without throwing', () => {
    for (const value of [
      null,
      {},
      { ...emptyBoardResult(5000), groups: { A: null } },
      { ...emptyBoardResult(5000), eagleIds: [4] },
      { ...emptyBoardResult(5000), total: NaN },
    ]) {
      expect(boardResultSchema.safeParse(value).success).toBe(false);
    }
  });
  it('rejects cycles, missing references and disconnected groups', () => {
    const group = {
      id: 'A',
      parentId: '',
      depth: 0,
      option: 'WOLF',
      key: null,
      eagleCount: 0,
      fullEagleCount: 0,
      childIds: ['A'],
      eagleIds: [],
    };
    expect(
      boardResultSchema.safeParse({ ...emptyBoardResult(5000), rootGroupIds: ['A'], groups: { A: group } })
        .success,
    ).toBe(false);
    expect(
      boardResultSchema.safeParse({ ...emptyBoardResult(5000), rootGroupIds: ['missing'] }).success,
    ).toBe(false);
    expect(
      boardResultSchema.safeParse({ ...emptyBoardResult(5000), groups: { A: { ...group, childIds: [] } } })
        .success,
    ).toBe(false);
  });
  it('checks option elements and stream identities', () => {
    expect(filterOptionsSchema.safeParse(emptyFilterOptions()).success).toBe(true);
    expect(filterOptionsSchema.safeParse({ ...emptyFilterOptions(), wolves: [null] }).success).toBe(false);
    expect(filterOptionsSchema.safeParse({ ...emptyFilterOptions(), fangs: [2] }).success).toBe(false);
    for (const revision of [-1, Infinity, NaN, 0.5])
      expect(streamVersionSchema.safeParse({ epoch: 'e', revision }).success).toBe(false);
    expect(streamVersionSchema.safeParse({ epoch: '', revision: 1 }).success).toBe(false);
  });
});
