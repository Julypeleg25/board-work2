import { withCurrentRequest } from './current-request';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { Action } from '@ngrx/store';
import { BehaviorSubject, firstValueFrom, of, Subject, toArray } from 'rxjs';
import { BoardQuery, BoardResult } from '@herd/contract';
import {
  BoardsActions,
  boardsFeature,
  BoardsState,
  ConnectionState,
  eyeForNewcomer,
  hasBadge,
  HerdApi,
  HerdSocket,
  initialBoardsState,
  initialMapVisibilityState,
  initialSavedBoardsState,
  localSavedBoardsStorage,
  MapActions,
  mapVisibilityFeature,
  MAX_OPEN_BOARDS,
  savedBoardsFeature,
  SavedBoardsActions,
  SavedBoardsState,
} from '../src';

/** Phase 8 review findings: one focused regression test per fix. */

const query = (foxIds: string[], extra: Partial<BoardQuery> = {}): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { foxIds },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 5000,
  ...extra,
});
const result = (total: number): BoardResult => ({
  total,
  limit: 5000,
  truncated: false,
  eagleIds: [],
  rootGroupIds: [],
  groups: {},
});
const snapshot = (boardId: string, total: number, revision = 1) =>
  BoardsActions.boardEventReceived({
    event: { kind: 'snapshot', boardId, epoch: 'e', revision, result: result(total) },
  });
const count = (boardId: string, total: number, revision = 1) =>
  SavedBoardsActions.countEventReceived({ event: { kind: 'count', boardId, epoch: 'c', revision, total } });
const reduceSaved = (state: SavedBoardsState, ...actions: Action[]) =>
  actions.reduce(withCurrentRequest(savedBoardsFeature.reducer), state);
const reduceBoards = (state: BoardsState, ...actions: Action[]) =>
  actions.reduce(withCurrentRequest(boardsFeature.reducer), state);

describe('CL-P1-1: restoring saved boards validates the full persisted query', () => {
  const storageWith = (entries: unknown[]) => {
    const items = new Map<string, string>([['herd-board.saved-boards.v1', JSON.stringify(entries)]]);
    return localSavedBoardsStorage({
      getItem: (k) => items.get(k) ?? null,
      setItem: (k, v) => void items.set(k, v),
    });
  };

  it('drops entries with a null selection, missing filters, bad sort, bad limit or bad totals and keeps valid ones', () => {
    const valid = { boardId: 'ok', rootLabel: 'OK', query: query(['1']), open: false, acknowledgedTotal: 3 };
    const { filters: _filters, ...withoutFilters } = query(['1']);
    const storage = storageWith([
      valid,
      { ...valid, boardId: 'nullSelection', query: { ...query(['1']), selection: null } },
      { ...valid, boardId: 'noFilters', query: withoutFilters },
      { ...valid, boardId: 'badSort', query: { ...query(['1']), sort: { field: 'NOPE', direction: 'ASC' } } },
      { ...valid, boardId: 'badLimit', query: { ...query(['1']), limit: 0 } },
      { ...valid, boardId: 'badGroup', query: { ...query(['1']), groupBy: ['NOPE'] } },
      { ...valid, boardId: 'badTotal', acknowledgedTotal: 'x' },
      { ...valid, boardId: 'badFilter', query: { ...query(['1']), filters: { fang: 'not-a-list' } } },
      null,
      'text',
    ]);
    const loaded = storage.load();
    expect(loaded.map((board) => board.boardId)).toEqual(['ok']);
    expect(loaded[0]).toEqual(valid);
    // what is restored works with the reducers and selectors without throwing
    const state = reduceSaved(initialSavedBoardsState, SavedBoardsActions.restored({ boards: loaded }));
    expect(state.boards['ok']).toMatchObject({ open: false, acknowledgedTotal: 3 });
  });
});

describe('CL-P2-2: changing a board query resets the acknowledged total', () => {
  it('shows no badge when a board is closed after its count query changed but before its new snapshot', () => {
    let state = reduceSaved(
      initialSavedBoardsState,
      BoardsActions.boardOpened({ boardId: 'b1', rootLabel: 'B1', query: query(['1']) }),
      snapshot('b1', 812),
      BoardsActions.boardQueryChanged({ boardId: 'b1', query: query(['1', '2']) }),
    );
    expect(state.boards['b1'].acknowledgedTotal).toBeUndefined();
    state = reduceSaved(state, BoardsActions.boardClosed({ boardId: 'b1' }), count('b1', 900));
    expect(hasBadge(state.boards['b1'])).toBe(false); // 900 is the new query's first total, not a change
    state = reduceSaved(state, count('b1', 901, 2));
    expect(hasBadge(state.boards['b1'])).toBe(true);
  });

  it('keeps the acknowledged total when only sort, grouping or limit change (same exact count)', () => {
    const state = reduceSaved(
      initialSavedBoardsState,
      BoardsActions.boardOpened({ boardId: 'b1', rootLabel: 'B1', query: query(['1']) }),
      snapshot('b1', 812),
      BoardsActions.boardQueryChanged({
        boardId: 'b1',
        query: query(['1'], { sort: { field: 'EAGLE_ID', direction: 'DESC' } }),
      }),
    );
    expect(state.boards['b1'].acknowledgedTotal).toBe(812);
  });
});

describe('CL-P2-3: deleting an open saved board also closes it in the boards state', () => {
  it('keeps the open-board cap of both states in step', () => {
    const opens = Array.from({ length: MAX_OPEN_BOARDS }, (_, i) =>
      BoardsActions.boardOpened({ boardId: `b${i}`, rootLabel: `B${i}`, query: query([String(i)]) }),
    );
    let boards = reduceBoards(initialBoardsState, ...opens);
    let saved = reduceSaved(initialSavedBoardsState, ...opens);
    const del = SavedBoardsActions.boardDeleted({ boardId: 'b0' });
    boards = reduceBoards(boards, del);
    saved = reduceSaved(saved, del);
    expect(boards.boards['b0']).toBeUndefined();
    expect(saved.boards['b0']).toBeUndefined();
    const next = BoardsActions.boardOpened({ boardId: 'new', rootLabel: 'New', query: query(['x']) });
    boards = reduceBoards(boards, next);
    saved = reduceSaved(saved, next);
    expect(boards.boards['new']).toBeDefined();
    expect(saved.boards['new']?.open).toBe(true);
  });
});

describe('CL-P2-6 / A-P2-11: folder toggles and map saves are per-eagle explicit actions', () => {
  const reducer = mapVisibilityFeature.reducer;

  it('lets an eagle shown through a folder win over an older hiding policy of another folder', () => {
    let s = reducer(
      initialMapVisibilityState,
      MapActions.folderToggled({ eagleIds: [], folderIds: ['b2/B'], show: false }),
    );
    s = reducer(s, MapActions.folderToggled({ eagleIds: ['e1'], folderIds: ['b1/A'], show: true }));
    expect(s.eagleActions['e1']).toEqual({ show: true, seq: s.seq });
    // the board holding b2/B is reopened and e1 appears there: the newer folder action on e1 wins
    expect(eyeForNewcomer('e1', ['b2/B'], s)).toBe(true);
  });

  it('lets a saved eagle win over an older hiding folder policy', () => {
    let s = reducer(
      initialMapVisibilityState,
      MapActions.folderToggled({ eagleIds: [], folderIds: ['b2/B'], show: false }),
    );
    s = reducer(s, MapActions.eaglesSaved({ eagleIds: ['x1'] }));
    expect(s.shownOnMap['x1']).toBe(true);
    expect(s.eagleActions['x1']).toEqual({ show: true, seq: s.seq });
    expect(eyeForNewcomer('x1', ['b2/B'], s)).toBe(true);
    // a later folder hide is newer again
    s = reducer(s, MapActions.folderToggled({ eagleIds: [], folderIds: ['b2/B'], show: false }));
    expect(eyeForNewcomer('x1', ['b2/B'], s)).toBe(false);
  });
});

describe('A-P2-12: malformed count events are rejected, never turned into LOADING', () => {
  it('drops malformed wire events from the count stream and keeps the last confirmed state', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const wire = [
      { kind: 'count', boardId: 'b', epoch: 'e', revision: 1, state: null, reason: null, total: 7 },
      { kind: 'count', boardId: 'b', epoch: 'e', revision: 2, state: null, reason: null, total: null },
      {
        kind: 'status',
        boardId: 'b',
        epoch: null,
        revision: null,
        state: 'BOGUS',
        reason: null,
        total: null,
      },
      { kind: 'weird', boardId: 'b', epoch: null, revision: null, state: 'READY', reason: null, total: null },
      { kind: 'count', boardId: 'b', epoch: 'e', revision: 3, state: null, reason: null, total: -1 },
    ];
    const socket = {
      state$: new BehaviorSubject<ConnectionState>('connected'),
      reconnected$: new Subject<void>(),
      execute: vi.fn(async () => ({ handle: 'h1', ids: 1 })),
      subscribe: vi.fn(() => of(...wire)),
      dispose: async () => undefined,
    } as unknown as HerdSocket;
    const events = await firstValueFrom(
      new HerdApi(socket)
        .boardCount('b', { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] }, filters: {} })
        .pipe(toArray()),
    );
    expect(events).toEqual([{ kind: 'count', boardId: 'b', epoch: 'e', revision: 1, total: 7 }]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();

    let state = reduceSaved(
      initialSavedBoardsState,
      SavedBoardsActions.restored({
        boards: [{ boardId: 'b', rootLabel: 'B', query: query(['1']), open: false }],
      }),
    );
    for (const event of events) state = reduceSaved(state, SavedBoardsActions.countEventReceived({ event }));
    expect(state.boards['b']).toMatchObject({ countState: 'READY', latestTotal: 7 });
  });
});
