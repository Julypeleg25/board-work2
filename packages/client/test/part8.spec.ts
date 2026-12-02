import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { BoardGroup, BoardQuery, BoardResult } from '@herd/contract';
import {
  BoardsActions,
  boardsFeature,
  initialBoardsState,
  selectBoardRows,
  selectBoardSubscriptionRequests,
  cardColumnsForWidth,
  cardEagleIdsInRange,
  cardRowForEagle,
  packBoardCardRows,
  flattenBoardRows,
  CardColumns,
  EagleViewsActions,
  eagleViewportsFeature,
  selectWantedEagleViews,
  SavedBoardsActions,
  filterOptionsPanelsFeature,
  FilterOptionsPanelActions,
  toBoardEvent,
} from '../src';
import { withCurrentRequest } from './current-request';

const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { foxIds: ['301'] },
  filters: {},
  groupBy: ['WOLF'],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 5000,
};
const group = (id: string, eagleIds: string[]): BoardGroup => ({
  id,
  parentId: '',
  depth: 0,
  option: 'WOLF',
  key: id,
  eagleCount: eagleIds.length,
  fullEagleCount: eagleIds.length,
  childIds: [],
  eagleIds,
});
const result: BoardResult = {
  total: 5,
  limit: 5000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: ['A', 'B'],
  groups: { A: group('A', ['1', '2']), B: group('B', ['3', '4', '5']) },
};
const reduce = withCurrentRequest(boardsFeature.reducer);
const snapshot = (value: BoardResult, revision: number) =>
  BoardsActions.boardEventReceived({
    requestGeneration: 0,
    fingerprint: '',
    event: { kind: 'snapshot', boardId: 'b', epoch: 'e', revision, result: value },
  });
function open() {
  const action = BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query });
  return boardsFeature.reducer(initialBoardsState, action);
}
function publish(state: ReturnType<typeof open>, value = result, revision = 1) {
  const action = snapshot(value, revision);
  const current = {
    ...action,
    requestGeneration: state.boards['b'].requestGeneration,
    fingerprint: state.boards['b'].fingerprint,
  };
  return boardsFeature.reducer(state, current);
}

describe('Part 8 board expansion and response integrity', () => {
  it('prunes removed groups on publication, retains present groups and ignores nonexistent toggles', () => {
    let state = publish(open());
    state = reduce(state, BoardsActions.groupToggled({ boardId: 'b', groupId: 'A' }));
    state = reduce(state, BoardsActions.groupToggled({ boardId: 'b', groupId: 'B' }));
    expect(reduce(state, BoardsActions.groupToggled({ boardId: 'b', groupId: 'absent' }))).toBe(state);
    expect(reduce(state, BoardsActions.groupToggled({ boardId: 'b', groupId: '__proto__' }))).toBe(state);
    state = publish(
      state,
      { ...result, total: 2, rootGroupIds: ['A'], groups: { A: result.groups['A'] } },
      2,
    );
    expect(state.boards['b'].expandedGroupIds).toEqual(['A']);
    const next = reduce(
      state,
      BoardsActions.boardQueryChanged({ boardId: 'b', query: { ...query, groupBy: [] } }),
    );
    expect(next.boards['b'].result).toBeUndefined();
    expect(next.boards['b'].expandedGroupIds).toEqual([]);
  });

  it('rejects impossible wire membership while retaining the same-query complete result', () => {
    const state = publish(open());
    const malformed = toBoardEvent({
      kind: 'snapshot',
      boardId: 'b',
      epoch: 'e',
      revision: 2,
      result: { ...result, groups: { ...result.groups, B: group('B', ['1', '4', '5']) } },
    });
    expect(malformed).toMatchObject({ kind: 'status', state: 'FAILED', reason: 'invalid_response' });
    const failed = boardsFeature.reducer(
      state,
      BoardsActions.boardEventReceived({
        event: malformed,
        requestGeneration: state.boards['b'].requestGeneration,
        fingerprint: state.boards['b'].fingerprint,
      }),
    );
    expect(failed.boards['b'].result).toBe(result);
    expect(failed.boards['b'].state).toBe('FAILED');
  });

  it('does not change board subscriptions or ordered row selectors when packing for resize', () => {
    const state = publish(open());
    const root = { boards: state };
    const rows = selectBoardRows('b')(root);
    const requests = selectBoardSubscriptionRequests(root);
    for (const columns of [1, 2, 3, 1] as const) packBoardCardRows(rows, columns);
    expect(selectBoardRows('b')(root)).toBe(rows);
    expect(selectBoardSubscriptionRequests(root)).toBe(requests);
  });
});

describe('Part 8 physical card row model', () => {
  it.each([1, 2, 3] as CardColumns[])(
    'preserves group order, boundaries and partial rows at %i columns',
    (columns) => {
      const logical = flattenBoardRows('b', result, ['A', 'B']);
      const packed = packBoardCardRows(logical, columns);
      expect(cardEagleIdsInRange(packed, 0, packed.length)).toEqual(['1', '2', '3', '4', '5']);
      expect(packed.filter((r) => r.kind === 'group').map((r) => r.groupId)).toEqual(['A', 'B']);
      for (const row of packed) {
        if (row.kind !== 'eagles') continue;
        expect(row.eagleIds.length).toBeLessThanOrEqual(columns);
        const leaves = row.eagleIds.map((id) => (['1', '2'].includes(id) ? 'A' : 'B'));
        expect(new Set(leaves).size).toBe(1);
      }
      expect(packed.at(-1)).toMatchObject({ kind: 'eagles' });
      expect(cardEagleIdsInRange(packed, packed.length - 1, packed.length)).toContain('5');
    },
  );

  it('reconciles an eagle anchor through 1/2/3-column resizes and reports disappeared anchors', () => {
    const logical = flattenBoardRows('b', result, ['A', 'B']);
    for (const width of [320, 550, 850, 320]) {
      const columns = cardColumnsForWidth(width, 250, 16);
      const rows = packBoardCardRows(logical, columns);
      const index = cardRowForEagle(rows, '4');
      expect(cardEagleIdsInRange(rows, index, index + 1)).toContain('4');
      expect(cardRowForEagle(rows, 'not-included')).toBe(-1);
    }
    expect([320, 550, 850, 320].map((w) => cardColumnsForWidth(w, 250, 16))).toEqual([1, 2, 3, 1]);
  });

  it('packs the full confirmed cap but reports only mounted rows for detail requests', () => {
    const eagleIds = Array.from({ length: 5000 }, (_, i) => String(i));
    const full: BoardResult = {
      ...result,
      total: 60000,
      truncated: true,
      eagleIds,
      groups: {},
      rootGroupIds: [],
    };
    for (const columns of [1, 2, 3] as const) {
      const rows = packBoardCardRows(flattenBoardRows('b', full, []), columns);
      expect(rows.length).toBe(Math.ceil(5000 / columns));
      expect(cardEagleIdsInRange(rows, 0, rows.length)).toEqual(eagleIds);
      expect(cardEagleIdsInRange(rows, 3, 13)).toHaveLength(10 * columns);
    }
  });

  it('handles empty/collapsed results and the maximum supported group depth', () => {
    expect(packBoardCardRows([], 3)).toEqual([]);
    expect(cardEagleIdsInRange(packBoardCardRows(flattenBoardRows('b', result, []), 3), 0, 10)).toEqual([]);
    const groups: Record<string, BoardGroup> = {};
    for (let depth = 0; depth < 20; depth++) {
      const id = `g${depth}`;
      groups[id] = {
        ...group(id, depth === 19 ? ['one'] : []),
        parentId: depth ? `g${depth - 1}` : '',
        depth,
        eagleCount: 1,
        fullEagleCount: 1,
        childIds: depth === 19 ? [] : [`g${depth + 1}`],
      };
    }
    const tree: BoardResult = { ...result, total: 1, rootGroupIds: ['g0'], groups };
    const rows = packBoardCardRows(flattenBoardRows('b', tree, Object.keys(groups)), 3);
    expect(rows).toHaveLength(21);
    expect(cardEagleIdsInRange(rows, 19, 21)).toEqual(['one']);
  });
});

describe('Part 8 explicit viewport ownership', () => {
  it('switches views atomically and closes only the deleted board consumers, retaining shared/map interest', () => {
    const changed = EagleViewsActions.viewportChanged;
    const reduce = eagleViewportsFeature.reducer;
    let state = reduce({}, changed({ consumerId: 'panel', boardId: 'b', view: 'ROW', eagleIds: ['1'] }));
    state = reduce(state, changed({ consumerId: 'panel', boardId: 'b', view: 'CARD', eagleIds: ['1'] }));
    expect(selectWantedEagleViews.projector(state).has('ROW')).toBe(false);
    state = reduce(state, changed({ consumerId: 'other', boardId: 'other', view: 'CARD', eagleIds: ['1'] }));
    state = reduce(state, changed({ consumerId: 'map', view: 'MAP', eagleIds: ['1', 'saved'] }));
    state = reduce(state, SavedBoardsActions.boardDeleted({ boardId: 'b' }));
    expect(Object.keys(state)).toEqual(['other', 'map']);
    const wanted = selectWantedEagleViews.projector(state);
    expect([...wanted.get('CARD')!]).toEqual(['1']);
    expect([...wanted.get('MAP')!]).toEqual(['1', 'saved']);
    state = reduce(state, BoardsActions.boardClosed({ boardId: 'other' }));
    expect(Object.keys(state)).toEqual(['map']);
  });

  it('removes a deleted board filter panel without closing unrelated panels', () => {
    const reduce = filterOptionsPanelsFeature.reducer;
    let panels = reduce({}, FilterOptionsPanelActions.opened({ boardId: 'b' }));
    panels = reduce(panels, FilterOptionsPanelActions.opened({ boardId: 'other' }));
    expect(reduce(panels, SavedBoardsActions.boardDeleted({ boardId: 'b' }))).toEqual({ other: true });
  });
});
