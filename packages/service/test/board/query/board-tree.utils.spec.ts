import { GroupOption, TOP_LEVEL_GROUP_PARENT_ID } from '@herd/models';
import { describe, expect, it } from 'vitest';
import { buildBoardTree } from '../../../src/board/query/board-tree.utils';

describe('group ids', () => {
  it('keeps a missing value, a literal tilde, its escaped text and empty text in distinct groups', () => {
    const groupValues = [null, '~', '%7E', ''];
    const { rootGroupIds } = buildBoardTree(
      { total: 4, rows: groupValues.map((value, index) => ({ id: String(index), g0: value, n0: 1 })) },
      [GroupOption.FANG],
    );

    expect(new Set(rootGroupIds).size).toBe(groupValues.length);
  });

  it('escapes the separators so a value cannot imitate a nested path', () => {
    const { rootGroupIds } = buildBoardTree({ total: 1, rows: [{ id: 'a', g0: 'A/FANG=B', n0: 1 }] }, [
      GroupOption.FOX_NAME,
    ]);

    expect(rootGroupIds).toEqual(['FOX_NAME=A%2FFANG%3DB']);
  });

  it('nests under the parent group', () => {
    const { groups } = buildBoardTree(
      { total: 1, rows: [{ id: 'a', g0: 'Den A', g1: 'FULL', n0: 1, n1: 1 }] },
      [GroupOption.FOX_NAME, GroupOption.HUNT_STATUS],
    );

    expect(groups['FOX_NAME=Den%20A'].childIds).toEqual(['FOX_NAME=Den%20A/HUNT_STATUS=FULL']);
  });
});

describe('buildBoardTree', () => {
  it('returns the eagles in row order when the board is not grouped', () => {
    const boardResult = buildBoardTree(
      {
        total: 3,
        rows: [{ id: 'c' }, { id: 'a' }, { id: 'b' }],
      },
      [],
    );

    expect(boardResult).toEqual({
      total: 3,
      limitedCount: 3,
      eagleIds: ['c', 'a', 'b'],
      rootGroupIds: [],
      groups: {},
    });
  });

  it('reports the full total and the number of eagles returned when more match than were returned', () => {
    const boardResult = buildBoardTree({ total: 9, rows: [{ id: 'a' }, { id: 'b' }] }, []);

    expect(boardResult.total).toBe(9);
    expect(boardResult.limitedCount).toBe(2);
  });

  it('builds nested groups in row order and keeps eagle order inside each leaf', () => {
    const boardResult = buildBoardTree(
      {
        total: 4,
        rows: [
          { id: 'e2', g0: 'Den A', n0: 1, g1: 'NOT', n1: 1 },
          { id: 'e4', g0: 'Den B', n0: 3, g1: 'FULL', n1: 1 },
          { id: 'e3', g0: 'Den B', n0: 3, g1: 'NOT', n1: 2 },
          { id: 'e1', g0: 'Den B', n0: 3, g1: 'NOT', n1: 2 },
        ],
      },
      [GroupOption.FOX_NAME, GroupOption.HUNT_STATUS],
    );

    expect(boardResult.eagleIds).toEqual([]);
    expect(boardResult.rootGroupIds).toEqual(['FOX_NAME=Den%20A', 'FOX_NAME=Den%20B']);
    expect(boardResult.groups['FOX_NAME=Den%20B']).toEqual({
      id: 'FOX_NAME=Den%20B',
      parentId: TOP_LEVEL_GROUP_PARENT_ID,
      depth: 0,
      option: GroupOption.FOX_NAME,
      key: 'Den B',
      eagleCount: 3,
      fullEagleCount: 3,
      childIds: ['FOX_NAME=Den%20B/HUNT_STATUS=FULL', 'FOX_NAME=Den%20B/HUNT_STATUS=NOT'],
      eagleIds: [],
    });
    expect(boardResult.groups['FOX_NAME=Den%20B/HUNT_STATUS=NOT']).toMatchObject({
      parentId: 'FOX_NAME=Den%20B',
      depth: 1,
      eagleCount: 2,
      eagleIds: ['e3', 'e1'],
    });
  });

  it('keeps the same inner value under different parents as separate groups', () => {
    const boardResult = buildBoardTree(
      {
        total: 2,
        rows: [
          { id: 'e1', g0: 'Den A', n0: 1, g1: 'NOT', n1: 1 },
          { id: 'e2', g0: 'Den B', n0: 1, g1: 'NOT', n1: 1 },
        ],
      },
      [GroupOption.FOX_NAME, GroupOption.HUNT_STATUS],
    );

    expect(Object.keys(boardResult.groups)).toEqual([
      'FOX_NAME=Den%20A',
      'FOX_NAME=Den%20A/HUNT_STATUS=NOT',
      'FOX_NAME=Den%20B',
      'FOX_NAME=Den%20B/HUNT_STATUS=NOT',
    ]);
  });

  it('collects eagles without a group value under a group with a null key', () => {
    const boardResult = buildBoardTree(
      {
        total: 2,
        rows: [
          { id: 'e1', g0: 'bite', n0: 1 },
          { id: 'e2', g0: null, n0: 1 },
        ],
      },
      [GroupOption.FANG],
    );

    expect(boardResult.groups['FANG=~']).toMatchObject({ key: null, eagleIds: ['e2'] });
  });

  it('reports the full group size separately from the eagles shown when more eagles match than were returned', () => {
    const boardResult = buildBoardTree(
      {
        total: 50,
        rows: [
          { id: 'e1', g0: 'bite', n0: 50 },
          { id: 'e2', g0: 'bite', n0: 50 },
        ],
      },
      [GroupOption.FANG],
    );

    expect(boardResult.groups['FANG=bite']).toMatchObject({ eagleCount: 2, fullEagleCount: 50 });
  });
});
