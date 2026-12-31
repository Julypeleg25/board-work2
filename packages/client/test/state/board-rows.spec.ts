import { describe, expect, it } from 'vitest';
import { cardColumnsForWidth, packBoardCardRows } from '../../src/state/board-card-rows';
import { flattenBoardRows, type BoardRow } from '../../src/state/board-rows';
import { createBoardGroup, createBoardResult } from '../helpers/test-data';

const groupedResult = createBoardResult({
  total: 3,
  eagleIds: ['101', '102', '103'],
  rootGroupIds: ['bite', 'claw'],
  groups: {
    bite: createBoardGroup({ id: 'bite', eagleCount: 2, fullEagleCount: 5, childIds: ['bite/north'] }),
    'bite/north': createBoardGroup({
      id: 'bite/north',
      parentId: 'bite',
      depth: 1,
      key: 'north',
      eagleCount: 2,
      fullEagleCount: 2,
      eagleIds: ['101', '102'],
    }),
    claw: createBoardGroup({ id: 'claw', key: null, eagleCount: 1, fullEagleCount: 1, eagleIds: ['103'] }),
  },
});

const describeRows = (rows: readonly BoardRow[]): string[] =>
  rows.map((row) => `${'  '.repeat(row.depth)}${row.kind === 'group' ? `[${row.groupId}]` : row.eagleId}`);

describe('flattenBoardRows', () => {
  it('lists the eagles in result order when the board is not grouped', () => {
    const rows = flattenBoardRows('board-1', createBoardResult({ eagleIds: ['102', '101'] }), []);

    expect(rows).toEqual([
      { kind: 'eagle', rowId: 'board-1/#102', eagleId: '102', depth: 0 },
      { kind: 'eagle', rowId: 'board-1/#101', eagleId: '101', depth: 0 },
    ]);
  });

  it('shows only the root groups while every group is collapsed', () => {
    expect(describeRows(flattenBoardRows('board-1', groupedResult, []))).toEqual(['[bite]', '[claw]']);
  });

  it('shows the child groups of an expanded group, and eagles only under expanded groups', () => {
    expect(describeRows(flattenBoardRows('board-1', groupedResult, ['bite']))).toEqual([
      '[bite]',
      '  [bite/north]',
      '[claw]',
    ]);
    expect(describeRows(flattenBoardRows('board-1', groupedResult, ['bite', 'bite/north', 'claw']))).toEqual([
      '[bite]',
      '  [bite/north]',
      '    101',
      '    102',
      '[claw]',
      '  103',
    ]);
  });

  it('describes a group row with its label, counts and expanded state', () => {
    const [biteRow, clawRow] = flattenBoardRows('board-1', groupedResult, ['bite']).filter(
      (row) => row.kind === 'group' && row.depth === 0,
    );

    expect(biteRow).toEqual({
      kind: 'group',
      rowId: 'board-1/bite',
      groupId: 'bite',
      depth: 0,
      label: 'bite',
      eagleCount: 2,
      fullEagleCount: 5,
      expanded: true,
    });
    expect(clawRow).toMatchObject({ label: null, expanded: false });
  });

  it('gives every row an id that is unique across boards and groups', () => {
    const result = createBoardResult({
      rootGroupIds: ['a', 'b'],
      groups: {
        a: createBoardGroup({ id: 'a', eagleIds: ['101'] }),
        b: createBoardGroup({ id: 'b', eagleIds: ['101'] }),
      },
    });
    const rowIds = [
      ...flattenBoardRows('board-1', result, ['a', 'b']),
      ...flattenBoardRows('board-2', result, ['a', 'b']),
    ].map((row) => row.rowId);

    expect(new Set(rowIds).size).toBe(rowIds.length);
  });
});

describe('cardColumnsForWidth', () => {
  it('fits as many columns as the width allows, between one and three', () => {
    expect(cardColumnsForWidth(100, 300, 10)).toBe(1);
    expect(cardColumnsForWidth(609, 300, 10)).toBe(1);
    expect(cardColumnsForWidth(610, 300, 10)).toBe(2);
    expect(cardColumnsForWidth(920, 300, 10)).toBe(3);
    expect(cardColumnsForWidth(5000, 300, 10)).toBe(3);
  });
});

describe('packBoardCardRows', () => {
  const eagle = (eagleId: string, depth = 0): BoardRow => ({
    kind: 'eagle',
    rowId: `row-${eagleId}`,
    eagleId,
    depth,
  });
  const group = (groupId: string): BoardRow => ({
    kind: 'group',
    rowId: `row-${groupId}`,
    groupId,
    depth: 0,
    label: groupId,
    eagleCount: 0,
    fullEagleCount: 0,
    expanded: true,
  });

  it('packs eagles into card rows of the given number of columns', () => {
    const packedRows = packBoardCardRows(
      ['1', '2', '3', '4', '5'].map((id) => eagle(id)),
      2,
    );

    expect(packedRows).toEqual([
      { kind: 'eagles', rowId: 'row-1', depth: 0, eagleIds: ['1', '2'] },
      { kind: 'eagles', rowId: 'row-3', depth: 0, eagleIds: ['3', '4'] },
      { kind: 'eagles', rowId: 'row-5', depth: 0, eagleIds: ['5'] },
    ]);
  });

  it('keeps group rows and starts a new card row after each group', () => {
    const groupA = group('a');
    const groupB = group('b');

    const packedRows = packBoardCardRows([groupA, eagle('1', 1), groupB, eagle('2', 1), eagle('3', 1)], 3);

    expect(packedRows).toEqual([
      groupA,
      { kind: 'eagles', rowId: 'row-1', depth: 1, eagleIds: ['1'] },
      groupB,
      { kind: 'eagles', rowId: 'row-2', depth: 1, eagleIds: ['2', '3'] },
    ]);
  });

  it('does not mix eagles of different depths in one card row', () => {
    expect(packBoardCardRows([eagle('1', 1), eagle('2', 2)], 3)).toHaveLength(2);
  });
});
