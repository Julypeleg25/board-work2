import { describe, expect, it } from 'vitest';
import { assembleBoardTree, childGroupId } from '../src/board/query/tree-assembler';

describe('assembleBoardTree', () => {
  it('keeps null, literal tilde and encoded escape text in distinct groups', () => {
    const keys = [null, '~', '%7E', ''];
    expect(new Set(keys.map((key) => childGroupId('', 'FANG', key))).size).toBe(keys.length);
  });
  it('returns the eagles in board order when the board is not grouped', () => {
    const result = assembleBoardTree({
      total: 9,
      limit: 3,
      eagleIds: ['c', 'a', 'b'],
      groupBy: [],
      groupKeys: new Map(),
      fullGroupCounts: new Map(),
    });
    expect(result).toEqual({
      total: 9,
      limit: 3,
      truncated: true,
      eagleIds: ['c', 'a', 'b'],
      rootGroupIds: [],
      groups: {},
    });
  });

  it('builds nested groups with distinct-eagle counts and keeps board order inside leaves', () => {
    const result = assembleBoardTree({
      total: 4,
      limit: 5000,
      eagleIds: ['e3', 'e1', 'e2', 'e4'],
      groupBy: ['FOX_NAME', 'HUNT_STATUS'],
      groupKeys: new Map([
        ['e1', ['Den B', 'NOT']],
        ['e2', ['Den A', 'NOT']],
        ['e3', ['Den B', 'NOT']],
        ['e4', ['Den B', 'FULL']],
      ]),
      fullGroupCounts: new Map([
        [childGroupId('', 'FOX_NAME', 'Den A'), 1],
        [childGroupId('', 'FOX_NAME', 'Den B'), 3],
        [childGroupId(childGroupId('', 'FOX_NAME', 'Den A'), 'HUNT_STATUS', 'NOT'), 1],
        [childGroupId(childGroupId('', 'FOX_NAME', 'Den B'), 'HUNT_STATUS', 'NOT'), 2],
        [childGroupId(childGroupId('', 'FOX_NAME', 'Den B'), 'HUNT_STATUS', 'FULL'), 1],
      ]),
    });

    const denB = childGroupId('', 'FOX_NAME', 'Den B');
    const denBNot = childGroupId(denB, 'HUNT_STATUS', 'NOT');
    expect(result.rootGroupIds).toEqual([childGroupId('', 'FOX_NAME', 'Den A'), denB]);
    expect(result.groups[denB].eagleCount).toBe(3);
    expect(result.groups[denB].childIds).toEqual([childGroupId(denB, 'HUNT_STATUS', 'FULL'), denBNot]);
    expect(result.groups[denBNot].eagleIds).toEqual(['e3', 'e1']);
    expect(result.truncated).toBe(false);
  });

  it('collects eagles without a value under a null key, sorted like the text "null"', () => {
    const result = assembleBoardTree({
      total: 3,
      limit: 5000,
      eagleIds: ['e1', 'e2', 'e3'],
      groupBy: ['CLAN'],
      groupKeys: new Map<string, (string | null)[]>([
        ['e1', [null]],
        ['e2', ['ambush']],
        ['e3', ['zebra']],
      ]),
      fullGroupCounts: new Map([
        [childGroupId('', 'CLAN', null), 1],
        [childGroupId('', 'CLAN', 'ambush'), 1],
        [childGroupId('', 'CLAN', 'zebra'), 1],
      ]),
    });
    expect(result.rootGroupIds.map((id) => result.groups[id].key)).toEqual(['ambush', null, 'zebra']);
  });

  it('orders siblings by UTF-16 code units, like the default JavaScript sort', () => {
    const result = assembleBoardTree({
      total: 3,
      limit: 5000,
      eagleIds: ['e1', 'e2', 'e3'],
      groupBy: ['TRAIL_STEP'],
      groupKeys: new Map([
        ['e1', ['b']],
        ['e2', ['B']],
        ['e3', ['10']],
      ]),
      fullGroupCounts: new Map(['b', 'B', '10'].map((key) => [childGroupId('', 'TRAIL_STEP', key), 1])),
    });
    expect(result.rootGroupIds.map((id) => result.groups[id].key)).toEqual(['10', 'B', 'b']);
  });

  it('gives a group the same id whenever its key path is the same', () => {
    expect(childGroupId('', 'WOLF', 'Pack 1, Pack 2')).toBe(childGroupId('', 'WOLF', 'Pack 1, Pack 2'));
    expect(childGroupId('', 'WOLF', 'a/b')).not.toContain('a/b');
  });
});
