import { withCurrentRequest } from './current-request';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { BoardQuery, BoardResult, boardQueryCacheKey } from '@herd/contract';
import {
  applyVisibility,
  BoardsActions,
  boardsFeature,
  eagleIdsInRange,
  eagleFolders,
  flattenBoardRows,
  initialBoardsState,
  SubscriptionRequest,
  SubscriptionSet,
  visibilityForNewEagles,
  initialMapVisibilityState,
} from '../src';

const reducer = withCurrentRequest(boardsFeature.reducer);

const query = (wolfIds: string[]): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { wolfIds },
  filters: {},
  groupBy: ['WOLF'],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 5000,
});

const groupedResult: BoardResult = {
  total: 3,
  limit: 5000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: ['WOLF=Pack%20A', 'WOLF=Pack%20B'],
  groups: {
    'WOLF=Pack%20A': {
      id: 'WOLF=Pack%20A',
      parentId: '',
      depth: 0,
      option: 'WOLF',
      key: 'Pack A',
      eagleCount: 2,
      fullEagleCount: 2,
      childIds: [],
      eagleIds: ['e1', 'e2'],
    },
    'WOLF=Pack%20B': {
      id: 'WOLF=Pack%20B',
      parentId: '',
      depth: 0,
      option: 'WOLF',
      key: 'Pack B',
      eagleCount: 1,
      fullEagleCount: 1,
      childIds: [],
      eagleIds: ['e3'],
    },
  },
};

const opened = reducer(
  initialBoardsState,
  BoardsActions.boardOpened({ boardId: 'b1', rootLabel: 'Board 1', query: query(['w1']) }),
);

describe('boards reducer', () => {
  it('opens a board in LOADING state with its fingerprint', () => {
    expect(opened.boards['b1']).toMatchObject({
      state: 'LOADING',
      revision: 0,
      fingerprint: boardQueryCacheKey(query(['w1'])),
    });
  });

  it('applies snapshots in revision order and ignores stale or duplicate ones', () => {
    const snapshot = (revision: number, total: number) =>
      BoardsActions.boardEventReceived({
        event: { kind: 'snapshot', boardId: 'b1', revision, result: { ...groupedResult, total } },
      });
    let state = reducer(opened, snapshot(2, 3));
    state = reducer(state, snapshot(1, 99));
    state = reducer(state, snapshot(2, 99));
    expect(state.boards['b1']).toMatchObject({ revision: 2, state: 'READY' });
    expect(state.boards['b1'].result?.total).toBe(3);
  });

  it('keeps the last result visible when the board turns stale', () => {
    let state = reducer(
      opened,
      BoardsActions.boardEventReceived({
        event: { kind: 'snapshot', boardId: 'b1', revision: 1, result: groupedResult },
      }),
    );
    state = reducer(
      state,
      BoardsActions.boardEventReceived({
        event: { kind: 'status', boardId: 'b1', state: 'STALE', reason: 'db down' },
      }),
    );
    expect(state.boards['b1']).toMatchObject({ state: 'STALE', reason: 'db down', result: groupedResult });
  });

  it('resets the revision but keeps the result when the query really changes', () => {
    let state = reducer(
      opened,
      BoardsActions.boardEventReceived({
        event: { kind: 'snapshot', boardId: 'b1', revision: 5, result: groupedResult },
      }),
    );
    const same = reducer(
      state,
      BoardsActions.boardQueryChanged({ boardId: 'b1', query: query(['w1', 'w1']) }),
    );
    expect(same).toBe(state);
    state = reducer(state, BoardsActions.boardQueryChanged({ boardId: 'b1', query: query(['w2']) }));
    expect(state.boards['b1']).toMatchObject({ revision: 0, state: 'LOADING', result: undefined });
  });

  it('ignores events for boards that are not open', () => {
    const state = reducer(
      opened,
      BoardsActions.boardEventReceived({ event: { kind: 'status', boardId: 'zz', state: 'READY' } }),
    );
    expect(state).toBe(opened);
  });
});

describe('flattenBoardRows', () => {
  it('lists group headers and the eagles of expanded groups only', () => {
    const rows = flattenBoardRows('b1', groupedResult, ['WOLF=Pack%20B']);
    expect(
      rows.map((row) => (row.kind === 'group' ? `G:${row.label}:${row.eagleCount}` : `E:${row.eagleId}`)),
    ).toEqual(['G:Pack A:2', 'G:Pack B:1', 'E:e3']);
  });

  it('prefixes row ids with the board id so two boards never collide', () => {
    const [first] = flattenBoardRows('b2', groupedResult, []);
    expect(first.rowId).toBe('b2/WOLF=Pack%20A');
  });
});

describe('SubscriptionSet', () => {
  function fakeOpen() {
    const open = new Map<string, number>();
    const opener = vi.fn((request: SubscriptionRequest) => {
      open.set(request.key, (open.get(request.key) ?? 0) + 1);
      return () => open.set(request.key, (open.get(request.key) ?? 1) - 1);
    });
    return { opener, open };
  }

  const request = (key: string, wolfIds: string[]) => ({
    key,
    fingerprint: boardQueryCacheKey(query(wolfIds)),
  });

  it('reopens only the key whose fingerprint changed', () => {
    const { opener } = fakeOpen();
    const set = new SubscriptionSet(opener);
    set.sync([request('b1', ['w1']), request('b2', ['w2'])]);
    set.sync([request('b1', ['w1']), request('b2', ['w3'])]);
    expect(opener.mock.calls.map(([r]) => r.key)).toEqual(['b1', 'b2', 'b2']);
  });

  it('closes keys no longer requested, reports them released, and closes everything on dispose', () => {
    const { opener, open } = fakeOpen();
    const released = vi.fn();
    const set = new SubscriptionSet(opener, released);
    set.sync([request('b1', ['w1']), request('b2', ['w2'])]);
    set.sync([request('b1', ['w3'])]);
    expect(open.get('b2')).toBe(0);
    expect(released.mock.calls).toEqual([['b2']]); // b1 was reopened, not released
    set.dispose();
    expect(open.get('b1')).toBe(0);
    expect(set.openKeys).toEqual([]);
  });
});

describe('eagleIdsInRange', () => {
  it('returns the eagles of the rendered rows only, once each, in row order', () => {
    const rows = flattenBoardRows('b1', groupedResult, ['WOLF=Pack%20A', 'WOLF=Pack%20B']);
    // rows: [group A, e1, e2, group B, e3]
    expect(eagleIdsInRange(rows, 0, 2)).toEqual(['e1']);
    expect(eagleIdsInRange(rows, 2, 10)).toEqual(['e2', 'e3']);
    expect(eagleIdsInRange(rows, -5, 0)).toEqual([]);
  });
});

describe('map visibility (current behaviour)', () => {
  const folders = eagleFolders('b1', groupedResult);

  it('maps each eagle to the folders it sits under', () => {
    expect(folders.get('e3')).toEqual(['b1', 'b1/WOLF=Pack%20B']);
  });

  it('shows new eagles under folders whose children are shown, and keeps the rest unchanged', () => {
    const changes = visibilityForNewEagles({
      previousEagleIds: new Set(['e1']),
      currentFolders: folders,
      state: {
        ...initialMapVisibilityState,
        shownOnMap: { e2: true },
        showChildren: { 'b1/WOLF=Pack%20B': true },
        folderSeq: { 'b1/WOLF=Pack%20B': 1 },
        seq: 1,
      },
    });
    expect(changes).toEqual({ show: ['e3'], hide: [] }); // e2: no applicable action, its eye stays
  });

  it('applies changes without mutating the previous state', () => {
    const before = { ...initialMapVisibilityState, shownOnMap: { e1: false } };
    const after = applyVisibility(before, { show: ['e1'], hide: [] });
    expect(after.shownOnMap).toEqual({ e1: true });
    expect(before.shownOnMap).toEqual({ e1: false });
  });
});
