import { describe, expect, it } from 'vitest';
import { BoardGroup, BoardResult, emptyBoardResult } from '../src/board-result';
import { boardResultSchema } from '../src/response-schemas';

type MutableResult = Omit<BoardResult, 'groups'> & { groups: Record<string, BoardGroup> };
const valid = (): MutableResult => ({
  total: 3,
  limit: 5000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: ['A'],
  groups: {
    A: {
      id: 'A',
      parentId: '',
      depth: 0,
      option: 'WOLF',
      key: 'a',
      eagleCount: 3,
      fullEagleCount: 3,
      childIds: ['B', 'C'],
      eagleIds: [],
    },
    B: {
      id: 'B',
      parentId: 'A',
      depth: 1,
      option: 'FANG',
      key: 'b',
      eagleCount: 1,
      fullEagleCount: 1,
      childIds: [],
      eagleIds: ['1'],
    },
    C: {
      id: 'C',
      parentId: 'A',
      depth: 1,
      option: 'FANG',
      key: 'c',
      eagleCount: 2,
      fullEagleCount: 2,
      childIds: [],
      eagleIds: ['2', '3'],
    },
  },
});

describe('Part 8 complete displayed-population contract', () => {
  it.each([0, 1, 5000, 5001, 60000])('accepts exact ungrouped population for %i full matches', (total) => {
    const eagleIds = Array.from({ length: Math.min(total, 5000) }, (_, i) => String(i));
    expect(
      boardResultSchema.safeParse({ ...emptyBoardResult(5000), total, eagleIds, truncated: total > 5000 })
        .success,
    ).toBe(true);
  });

  it('accepts actual displayed descendant counts and an exact larger full total', () => {
    const result = valid();
    expect(boardResultSchema.parse(result)).toEqual(result);
    expect(boardResultSchema.safeParse({ ...result, limit: 3, total: 60000, truncated: true }).success).toBe(
      true,
    );
  });

  it.each([
    [
      'duplicate within leaf',
      (r: MutableResult) => {
        r.groups['C'] = { ...r.groups['C'], eagleIds: ['2', '2'] };
      },
    ],
    [
      'duplicate across leaves',
      (r: MutableResult) => {
        r.groups['C'] = { ...r.groups['C'], eagleIds: ['1', '3'] };
      },
    ],
    [
      'incorrect parent count',
      (r: MutableResult) => {
        r.groups['A'] = { ...r.groups['A'], eagleCount: 4 };
      },
    ],
    [
      'incorrect leaf count',
      (r: MutableResult) => {
        r.groups['C'] = { ...r.groups['C'], eagleCount: 1 };
      },
    ],
    [
      'zero displayed group',
      (r: MutableResult) => {
        r.groups['B'] = { ...r.groups['B'], eagleCount: 0, eagleIds: [] };
      },
    ],
    [
      'root/group mixture',
      (r: MutableResult) => {
        Object.assign(r, { eagleIds: ['4'] });
      },
    ],
    [
      'full total too small',
      (r: MutableResult) => {
        r.total = 2;
      },
    ],
    [
      'incomplete snapshot',
      (r: MutableResult) => {
        r.total = 4;
      },
    ],
    [
      'wrong truncation',
      (r: MutableResult) => {
        r.truncated = true;
      },
    ],
    [
      'duplicate root reference',
      (r: MutableResult) => {
        Object.assign(r, { rootGroupIds: ['A', 'A'] });
      },
    ],
    [
      'non-leaf membership',
      (r: MutableResult) => {
        r.groups['A'] = { ...r.groups['A'], eagleIds: ['4'] };
      },
    ],
  ] as const)('rejects %s', (_label, corrupt) => {
    const result = valid();
    corrupt(result);
    expect(boardResultSchema.safeParse(result).success).toBe(false);
  });

  it('rejects repeated ungrouped IDs and displays beyond the confirmed cap', () => {
    expect(
      boardResultSchema.safeParse({ ...emptyBoardResult(5), total: 2, eagleIds: ['1', '1'] }).success,
    ).toBe(false);
    expect(boardResultSchema.safeParse({ ...emptyBoardResult(10001) }).success).toBe(false);
  });
});
