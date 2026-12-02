import { createEagleViewCache } from '../src/eagle-views/eagle-view-cache';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { Action } from '@ngrx/store';
import { BehaviorSubject, Subject } from 'rxjs';
import { BoardQuery, BoardResult, DEFAULT_INTEREST_LIMITS } from '@herd/contract';
import {
  BoardEntry,
  folderContents,
  initialEagleViewsState,
  initialMapVisibilityState,
  MapActions,
  mapVisibilityFeature,
  MapVisibilityState,
  newEagleVisibilityActions,
  selectFolderEyes,
  selectMapEagleIds,
  selectMapFeatures,
  selectMapViewport,
  selectMapCandidates,
  displayedEagleIds,
} from '../src';

const reducer = mapVisibilityFeature.reducer;
/** A visibility state with the given eyes and folder policies (policies stamped at seq 1). */
const vs = (
  shownOnMap: Record<string, boolean>,
  showChildren: Record<string, boolean> = {},
  extra: Partial<MapVisibilityState> = {},
): MapVisibilityState => ({
  ...initialMapVisibilityState,
  shownOnMap,
  showChildren,
  folderSeq: Object.fromEntries(Object.keys(showChildren).map((f) => [f, 1])),
  seq: 1,
  ...extra,
});

/** Root → WOLF=A (leaf: e1, e2) and WOLF=B → FANG=x (leaf: e3). */
const result: BoardResult = {
  total: 3,
  limit: 5000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: ['A', 'B'],
  groups: {
    A: {
      id: 'A',
      parentId: '',
      depth: 0,
      option: 'WOLF',
      key: 'A',
      eagleCount: 2,
      fullEagleCount: 2,
      childIds: [],
      eagleIds: ['e1', 'e2'],
    },
    B: {
      id: 'B',
      parentId: '',
      depth: 0,
      option: 'WOLF',
      key: 'B',
      eagleCount: 1,
      fullEagleCount: 1,
      childIds: ['B/x'],
      eagleIds: [],
    },
    'B/x': {
      id: 'B/x',
      parentId: 'B',
      depth: 1,
      option: 'FANG',
      key: 'x',
      eagleCount: 1,
      fullEagleCount: 1,
      childIds: [],
      eagleIds: ['e3'],
    },
  },
};

const query: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: { wolfIds: ['w1'] },
  filters: {},
  groupBy: ['WOLF', 'FANG'],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 5000,
};

const board = (boardId: string, boardResult: BoardResult): BoardEntry => ({
  boardId,
  rootLabel: boardId,
  query,
  fingerprint: 'f',
  state: 'READY',
  revision: 1,
  result: boardResult,
  expandedGroupIds: [],
});

describe('map visibility reducer', () => {
  it('toggles eagles, and a folder toggles its eagles and the policy of the folder and its sub-folders', () => {
    let state = reducer(
      initialMapVisibilityState,
      MapActions.eaglesToggled({ eagleIds: ['e1'], show: true }),
    );
    expect(state.shownOnMap).toEqual({ e1: true });
    const { eagleIds, folderIds } = folderContents('b1', result, 'B');
    state = reducer(state, MapActions.folderToggled({ eagleIds, folderIds, show: true }));
    expect(state.shownOnMap).toEqual({ e1: true, e3: true });
    expect(state.showChildren).toEqual({ 'b1/B': true, 'b1/B/x': true });
  });

  it('hides everything and clears every folder policy on hide all, recording it as the newest action', () => {
    const state = { ...initialMapVisibilityState, ...vs({ e1: true }, { b1: true }), saved: ['s1'] };
    const after = reducer(state, MapActions.allHidden());
    expect(after.shownOnMap).toEqual({});
    expect(after.showChildren).toEqual({});
    expect(after.allAction).toEqual({ show: false, seq: 2 });
    expect(after.saved).toEqual(['s1']); // saved map ids are not board state
  });

  it('saves map eagles independently of boards, shows them, and unsaves them', () => {
    let state = reducer(initialMapVisibilityState, MapActions.eaglesSaved({ eagleIds: ['x1', 'x2'] }));
    expect(state.saved).toEqual(['x1', 'x2']);
    expect(state.shownOnMap).toEqual({ x1: true, x2: true });
    state = reducer(state, MapActions.eaglesUnsaved({ eagleIds: ['x1'] }));
    expect(state.saved).toEqual(['x2']);
  });
});

describe('folderContents', () => {
  it('terminates cyclic folder references without duplicating descendants', () => {
    const cyclic = {
      ...result,
      groups: { ...result.groups, A: { ...result.groups['A'], childIds: ['A', 'A'] } },
    };
    expect(folderContents('b1', cyclic, 'A')).toEqual({ eagleIds: ['e1', 'e2'], folderIds: ['b1/A'] });
    expect(displayedEagleIds(cyclic)).toEqual(['e1', 'e2', 'e3']);
  });
  it('collects the eagles and folders under the board root or a group', () => {
    expect(folderContents('b1', result, '')).toEqual({
      eagleIds: ['e1', 'e2', 'e3'],
      folderIds: ['b1', 'b1/A', 'b1/B', 'b1/B/x'],
    });
    expect(folderContents('b1', result, 'A')).toEqual({ eagleIds: ['e1', 'e2'], folderIds: ['b1/A'] });
  });
});

describe('map selectors', () => {
  it('preserves the complete membership union of ten 10k boards and independent saved IDs', () => {
    const results = Array.from({ length: 10 }, (_, boardIndex): BoardResult => ({
      ...result,
      total: 10000,
      limit: 10000,
      truncated: false,
      rootGroupIds: [],
      groups: {},
      eagleIds: Array.from({ length: 10000 }, (_, index) => String(boardIndex * 5000 + index)),
    }));
    const candidates = selectMapCandidates.projector(results, ['saved', '9999']);
    expect(candidates).toHaveLength(55001);
    expect(candidates.at(-1)).toBe('saved');
    const afterClose = selectMapCandidates.projector(results.slice(1), ['saved', '9999']);
    expect(afterClose).toContain('saved');
    expect(afterClose).toContain('9999');
    expect(afterClose).toContain('5000');
    expect(afterClose).not.toContain('0');
  });
  const boards = { b1: board('b1', result) };

  it('opens a folder eye when an eagle under it is shown', () => {
    const eyes = selectFolderEyes('b1').projector(boards, vs({ e3: true }));
    expect(eyes).toEqual({ '': true, A: false, B: true, 'B/x': true });
  });

  it('puts each board display-ordered eagles on the map, then saved ids, when their eye is open', () => {
    const candidates = selectMapCandidates.projector([result, undefined], ['s1', 'e2']);
    expect(candidates).toEqual(['e1', 'e2', 'e3', 's1']); // display order, de-duplicated
    expect(selectMapEagleIds.projector(candidates, { e3: true, e1: true, s1: true, gone: true })).toEqual([
      'e1',
      'e3',
      's1',
    ]);
  });

  it('delivers every displayed eagle without a separate map cap', () => {
    const big: BoardResult = {
      ...result,
      rootGroupIds: [],
      groups: {},
      eagleIds: Array.from({ length: 10000 }, (_, i) => `b${i}`),
    };
    const ids = displayedEagleIds(big);
    expect(ids).toHaveLength(10000);
    expect(ids[9999]).toBe('b9999');
  });

  it('reports a capped map instead of truncating silently', () => {
    const many = Array.from({ length: DEFAULT_INTEREST_LIMITS.MAP + 5 }, (_, i) => `e${i}`);
    const viewport = selectMapViewport.projector(many, DEFAULT_INTEREST_LIMITS, false);
    expect(viewport.eagleIds).toHaveLength(DEFAULT_INTEREST_LIMITS.MAP);
    expect(viewport).toMatchObject({ total: DEFAULT_INTEREST_LIMITS.MAP + 5, capped: true });
    expect(selectMapViewport.projector(['e1'], DEFAULT_INTEREST_LIMITS, false).capped).toBe(false);
  });

  it('draws only eagles whose MAP view has a location', () => {
    const features = selectMapFeatures.projector(
      { eagleIds: ['e1', 'e2', 'e3'], total: 3, capped: false, capacity: 'available' },
      createEagleViewCache({
        e1: { token: 't', stale: false, data: { longitude: 34.8, latitude: 32.1, huntStatus: 'NOT' } },
        e2: { token: 't', stale: false, data: { longitude: null, latitude: null, huntStatus: 'FULL' } },
      }),
    );
    expect(features).toEqual([{ eagleId: 'e1', longitude: 34.8, latitude: 32.1, huntStatus: 'NOT' }]);
  });
});

describe('newEagleVisibilityActions', () => {
  function run() {
    const boards$ = new Subject<Record<string, BoardEntry>>();
    const visibility$ = new BehaviorSubject<MapVisibilityState>(initialMapVisibilityState);
    const actions: Action[] = [];
    newEagleVisibilityActions(boards$, visibility$).subscribe((a) => actions.push(a));
    return { boards$, visibility$, actions };
  }
  const before: BoardResult = {
    ...result,
    groups: { ...result.groups, A: { ...result.groups['A'], eagleIds: ['e1'] } },
  };

  it('shows eagles that newly appear under a folder whose policy shows children', () => {
    const { boards$, visibility$, actions } = run();
    boards$.next({ b1: board('b1', before) });
    expect(actions).toEqual([]); // nothing applies: nothing changes
    visibility$.next(vs({}, { 'b1/A': true }));
    boards$.next({ b1: board('b1', result) });
    expect(actions).toEqual([
      MapActions.newEaglesResolved({
        changes: { show: ['e1', 'e2'], hide: [] },
        actions: { e1: { show: true, seq: 1 }, e2: { show: true, seq: 1 } },
      }),
    ]);
  });

  it('lets the latest explicit action win: an eagle hidden after the folder was opened stays hidden', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next(
      vs({ e2: false }, { 'b1/A': true }, { seq: 2, eagleActions: { e2: { show: false, seq: 2 } } }),
    );
    boards$.next({ b1: board('b1', result) });
    expect(actions).toEqual([
      MapActions.newEaglesResolved({
        changes: { show: ['e1'], hide: [] },
        actions: { e1: { show: true, seq: 1 } },
      }),
    ]);
  });

  it('lets a folder opened after an eagle was hidden show it when it enters (no tab memory outranks it)', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next({
      ...vs({ e2: false }, { 'b1/A': true }, { seq: 2, eagleActions: { e2: { show: false, seq: 1 } } }),
      folderSeq: { 'b1/A': 2 },
    });
    boards$.next({ b1: board('b1', result) });
    expect(actions).toEqual([
      MapActions.newEaglesResolved({
        changes: { show: ['e1', 'e2'], hide: [] },
        actions: { e1: { show: true, seq: 2 }, e2: { show: true, seq: 2 } },
      }),
    ]);
  });

  it('keeps the eye of an eagle that enters a folder without a policy (shown on another board stays shown)', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next(vs({ e3: true }, { 'a1/X': true }));
    boards$.next({ b1: board('b1', result) });
    expect(actions).toEqual([]);
  });

  it('applies hide all to later entrants until a newer action', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next(vs({ e1: true }, {}, { seq: 3, allAction: { show: false, seq: 3 } }));
    boards$.next({ b1: board('b1', result) });
    expect(actions).toEqual([
      MapActions.newEaglesResolved({
        changes: { show: [], hide: ['e1'] },
        actions: { e1: { show: false, seq: 3 }, e2: { show: false, seq: 3 }, e3: { show: false, seq: 3 } },
      }),
    ]);
  });

  it('compares a reopened board with nothing', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next(vs({}, { 'b1/A': true }));
    boards$.next({ b1: board('b1', result) });
    boards$.next({});
    boards$.next({ b1: board('b1', { ...result }) });
    expect(actions).toHaveLength(2);
  });

  it('inherits an ancestor policy through a nested group', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next(vs({}, { 'b1/B': true }));
    boards$.next({ b1: board('b1', result) });
    expect(actions).toEqual([
      MapActions.newEaglesResolved({
        changes: { show: ['e3'], hide: [] },
        actions: { e3: { show: true, seq: 1 } },
      }),
    ]);
  });

  it('resolves movement of an existing eagle into a newer folder policy', () => {
    const { boards$, visibility$, actions } = run();
    boards$.next({ b1: board('b1', before) });
    visibility$.next(
      vs(
        {},
        { 'b1/B': true },
        { seq: 2, folderSeq: { 'b1/B': 2 }, eagleActions: { e1: { show: false, seq: 1 } } },
      ),
    );
    const moved: BoardResult = {
      ...before,
      groups: {
        ...before.groups,
        A: { ...before.groups['A'], eagleIds: [] },
        'B/x': { ...before.groups['B/x'], eagleIds: ['e3', 'e1'] },
      },
    };
    boards$.next({ b1: board('b1', moved) });
    expect(actions).toEqual([
      MapActions.newEaglesResolved({
        changes: { show: ['e3', 'e1'], hide: [] },
        actions: { e3: { show: true, seq: 2 }, e1: { show: true, seq: 2 } },
      }),
    ]);
  });

  it('retains the original action sequence when a later membership has an older policy', () => {
    const { boards$, visibility$, actions } = run();
    visibility$.next(
      vs({ e1: true }, { 'b1/A': false, 'b2/A': true }, { seq: 2, folderSeq: { 'b1/A': 2, 'b2/A': 1 } }),
    );
    boards$.next({ b1: board('b1', before) });
    visibility$.next(reducer(visibility$.value as typeof initialMapVisibilityState, actions[0]));
    boards$.next({ b2: board('b2', before) });
    expect(actions).toHaveLength(1);
    expect(visibility$.value.eagleActions['e1']).toEqual({ show: false, seq: 2 });
    expect(visibility$.value.shownOnMap['e1']).toBe(false);
  });
});
