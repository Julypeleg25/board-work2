import { withCurrentRequest } from './current-request';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { Action } from '@ngrx/store';
import { BehaviorSubject, concat, firstValueFrom, NEVER, Observable, of, Subject } from 'rxjs';
import { BoardQuery, BoardResult } from '@herd/contract';
import {
  BoardsActions,
  boardsFeature,
  ConnectionState,
  DEFINE_SELECTION_MUTATION,
  hasBadge,
  HerdApi,
  HerdGraphQLError,
  HerdSocket,
  initialBoardsState,
  initialSavedBoardsState,
  localSavedBoardsStorage,
  MAX_OPEN_BOARDS,
  RELEASE_SELECTION_MUTATION,
  savedBoardsFeature,
  SavedBoardsActions,
  SavedBoardsState,
  savedBoardsPersistence,
  selectCountSubscriptionRequests,
  toBoardCountEvent,
} from '../src';

const query = (foxIds: string[], extra: Partial<BoardQuery> = {}): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { foxIds },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 5000,
  ...extra,
});
const result = (total: number): BoardResult => ({ total, limit: 5000, truncated: false, eagleIds: [], rootGroupIds: [], groups: {} });
const reduce = (state: SavedBoardsState, ...actions: Action[]) => actions.reduce(withCurrentRequest(savedBoardsFeature.reducer), state);
const snapshot = (boardId: string, total: number, revision = 1) =>
  BoardsActions.boardEventReceived({ event: { kind: 'snapshot', boardId, epoch: 'e', revision, result: result(total) } });
const count = (boardId: string, total: number, revision = 1) =>
  SavedBoardsActions.countEventReceived({ event: { kind: 'count', boardId, epoch: 'c', revision, total } });

describe('saved boards: closed-board count and badge', () => {
  const opened = reduce(
    initialSavedBoardsState,
    BoardsActions.boardOpened({ boardId: 'b1', rootLabel: 'B1', query: query(['1']) }),
    snapshot('b1', 812),
  );

  it('keeps a closed board with the total the user last saw, and badges only when the exact total changes', () => {
    let state = reduce(opened, BoardsActions.boardClosed({ boardId: 'b1' }));
    expect(state.boards['b1']).toMatchObject({ open: false, acknowledgedTotal: 812 });
    state = reduce(state, count('b1', 812));
    expect(hasBadge(state.boards['b1'])).toBe(false); // 812 → 812 (e.g. two eagles swapped): no badge
    state = reduce(state, count('b1', 813, 2));
    expect(hasBadge(state.boards['b1'])).toBe(true); // 812 → 813
    state = reduce(state, count('b1', 812, 3));
    expect(hasBadge(state.boards['b1'])).toBe(false); // back to what the user saw
  });

  it('never badges on status events, and clears the badge once the reopened board presents its snapshot', () => {
    let state = reduce(opened, BoardsActions.boardClosed({ boardId: 'b1' }), count('b1', 820));
    state = reduce(
      state,
      SavedBoardsActions.countEventReceived({ event: { kind: 'status', boardId: 'b1', state: 'STALE', reason: 'replica_lag' } }),
    );
    expect(hasBadge(state.boards['b1'])).toBe(true);
    state = reduce(state, BoardsActions.boardOpened({ boardId: 'b1', rootLabel: 'B1', query: query(['1']) }));
    expect(hasBadge(state.boards['b1'])).toBe(false); // open boards never badge
    state = reduce(state, snapshot('b1', 820), BoardsActions.boardClosed({ boardId: 'b1' }), count('b1', 820));
    expect(hasBadge(state.boards['b1'])).toBe(false);
  });

  it('opens at most ten boards at once, in both board states', () => {
    const actions = Array.from({ length: MAX_OPEN_BOARDS + 1 }, (_, i) =>
      BoardsActions.boardOpened({ boardId: `b${i}`, rootLabel: `B${i}`, query: query([String(i)]) }),
    );
    const saved = reduce(initialSavedBoardsState, ...actions);
    const boards = actions.reduce(withCurrentRequest(boardsFeature.reducer), initialBoardsState);
    expect(Object.values(saved.boards).filter((b) => b.open)).toHaveLength(MAX_OPEN_BOARDS);
    expect(Object.keys(boards.boards)).toHaveLength(MAX_OPEN_BOARDS);
  });

  it('asks for one count stream per closed board, keyed by the count query (not sort, grouping or limit)', () => {
    const state = reduce(
      opened,
      BoardsActions.boardOpened({ boardId: 'b2', rootLabel: 'B2', query: query(['1'], { limit: 10, groupBy: ['FANG'] }) }),
      BoardsActions.boardClosed({ boardId: 'b1' }),
      BoardsActions.boardClosed({ boardId: 'b2' }),
    );
    const requests = selectCountSubscriptionRequests.projector(state.boards);
    expect(requests.map((r) => r.boardId)).toEqual(['b1', 'b2']);
    expect(requests[0].fingerprint).toBe(requests[1].fingerprint);
  });

  it('restores persisted boards closed, starting from their remembered totals', () => {
    const state = reduce(
      initialSavedBoardsState,
      SavedBoardsActions.restored({ boards: [{ boardId: 'b9', rootLabel: 'B9', query: query(['9']), open: true, acknowledgedTotal: 5 }] }),
      count('b9', 6),
    );
    expect(state.boards['b9'].open).toBe(false);
    expect(hasBadge(state.boards['b9'])).toBe(true);
  });
});

describe('saved boards persistence', () => {
  it('ignores malformed storage and writes only when definitions or acknowledged totals change', async () => {
    const items = new Map<string, string>([['herd-board.saved-boards.v1', '[{"boardId":1}]']]);
    const storage = localSavedBoardsStorage({ getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) });
    const persisted$ = new Subject<{ boardId: string; rootLabel: string; query: BoardQuery; open: boolean }[]>();
    const actions: Action[] = [];
    const sub = savedBoardsPersistence(persisted$, storage).subscribe((a) => actions.push(a));
    expect(actions[0]).toEqual(SavedBoardsActions.restored({ boards: [] }));
    const boards = [{ boardId: 'b1', rootLabel: 'B1', query: query(['1']), open: true }];
    const save = vi.spyOn(storage, 'save');
    persisted$.next(boards);
    persisted$.next([...boards]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(storage.load()).toEqual(boards);
    sub.unsubscribe();
  });
});

describe('HerdApi selection handles', () => {
  function fakeSocket() {
    const reconnected$ = new Subject<void>();
    const executes: Array<{ operation: string; variables: Record<string, unknown> }> = [];
    const subscribes: Array<{ variables: Record<string, unknown> }> = [];
    let next = 0;
    const socket: HerdSocket = {
      state$: new BehaviorSubject<ConnectionState>('connected'),
      reconnected$,
      execute: vi.fn(async <T>(operation: string, variables: Record<string, unknown>) => {
        executes.push({ operation, variables });
        return { handle: `h${++next}`, ids: 1 } as T;
      }),
      subscribe: vi.fn(<T>(_operation: string, variables: Record<string, unknown>) => {
        subscribes.push({ variables });
        return of({ kind: 'status', boardId: 'b', epoch: null, revision: null, state: 'LOADING', reason: null } as T);
      }) as unknown as HerdSocket['subscribe'],
      dispose: async () => undefined,
    } as HerdSocket;
    return { socket, executes, subscribes, reconnected$ };
  }

  it('defines a selection once per socket and sends only its handle with board, count and options streams', async () => {
    const { socket, executes, subscribes } = fakeSocket();
    const api = new HerdApi(socket);
    await firstValueFrom(api.boardEvents('b1', query(['2', '1'])));
    await firstValueFrom(api.boardCount('b2', { herdEnvironment: 'LOCAL', selection: { foxIds: ['1', '2'] }, filters: {} }));
    await firstValueFrom(api.filterOptions({ herdEnvironment: 'LOCAL', selection: { foxIds: ['1', '2'] } }));
    expect(executes).toHaveLength(1);
    for (const { variables } of subscribes) {
      const q = variables['query'] as Record<string, unknown>;
      expect(q['selectionHandle']).toBe('h1');
      expect(q['selection']).toBeUndefined();
    }
  });

  const defines = (executes: Array<{ operation: string }>) => executes.filter((e) => e.operation === DEFINE_SELECTION_MUTATION);
  const releases = (executes: Array<{ operation: string; variables: Record<string, unknown> }>) =>
    executes.filter((e) => e.operation === RELEASE_SELECTION_MUTATION).map((e) => e.variables['handle']);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const open = (stream: Observable<unknown>) => {
    const seen: unknown[] = [];
    const errors: unknown[] = [];
    const sub = stream.subscribe({ next: (v) => seen.push(v), error: (e) => errors.push(e) });
    return { sub, seen, errors };
  };
  const live = <T>(value: T) => concat(of(value), NEVER);
  const status = { kind: 'status', boardId: 'b', epoch: null, revision: null, state: 'LOADING', reason: null };

  it('counts the streams of a handle and releases it on the service when the last one closes', async () => {
    const { socket, executes } = fakeSocket();
    (socket.subscribe as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => live(status));
    const api = new HerdApi(socket);
    const a = open(api.boardEvents('b1', query(['1'])));
    const b = open(api.boardCount('b2', { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] }, filters: {} }));
    await settle();
    a.sub.unsubscribe();
    await settle();
    expect(releases(executes)).toEqual([]);
    b.sub.unsubscribe();
    await settle();
    expect(releases(executes)).toEqual(['h1']);
    open(api.boardEvents('b1', query(['1']))); // defined again after the release
    await settle();
    expect(defines(executes)).toHaveLength(2);
  });

  it('keeps the handle when a stream switches to another query with the same selection', async () => {
    const { socket, executes } = fakeSocket();
    (socket.subscribe as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => live(status));
    const api = new HerdApi(socket);
    const first = open(api.boardEvents('b1', query(['1'])));
    await settle();
    first.sub.unsubscribe();
    open(api.boardEvents('b1', query(['1'], { limit: 5 })));
    await settle();
    expect(releases(executes)).toEqual([]);
    expect(defines(executes)).toHaveLength(1);
  });

  it('defines the selection again after a reconnect and never releases the old socket handle', async () => {
    const { socket, executes, reconnected$ } = fakeSocket();
    (socket.subscribe as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => live(status));
    const api = new HerdApi(socket);
    const before = open(api.boardEvents('b1', query(['1'])));
    await settle();
    reconnected$.next();
    before.sub.unsubscribe();
    open(api.boardEvents('b1', query(['1'])));
    await settle();
    expect(defines(executes)).toHaveLength(2);
    expect(releases(executes)).toEqual([]);
  });

  it('reopens a stream refused with UNKNOWN_SELECTION at once with a fresh handle, without an error', async () => {
    const { socket, executes } = fakeSocket();
    const subscribe = socket.subscribe as unknown as ReturnType<typeof vi.fn>;
    subscribe.mockImplementation(() => live(status));
    subscribe.mockImplementationOnce(
      () => new Observable((s) => s.error(new HerdGraphQLError('not defined', ['UNKNOWN_SELECTION']))),
    );
    const api = new HerdApi(socket);
    const stream = open(api.boardEvents('b1', query(['1'])));
    await settle();
    await settle();
    expect(stream.errors).toEqual([]);
    expect(stream.seen).toHaveLength(1);
    expect(defines(executes)).toHaveLength(2);
    const handles = subscribe.mock.calls.map(([, variables]) => (variables as { query: { selectionHandle: string } }).query.selectionHandle);
    expect(handles).toEqual(['h1', 'h2']);
    expect(releases(executes)).toEqual([]); // the unknown handle is never released
  });

  it('passes other stream errors on and releases the handle', async () => {
    const { socket, executes } = fakeSocket();
    (socket.subscribe as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Observable((s) => s.error(new HerdGraphQLError('full', ['REGISTRY_FULL']))),
    );
    const api = new HerdApi(socket);
    await expect(firstValueFrom(api.boardEvents('b1', query(['1'])))).rejects.toThrow('full');
    await settle();
    expect(releases(executes)).toEqual(['h1']);
  });

  it('turns wire count events into typed events and rejects anything malformed', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(toBoardCountEvent({ kind: 'count', boardId: 'b', epoch: 'e', revision: 2, state: null, reason: null, total: 7 })).toEqual({
      kind: 'count',
      boardId: 'b',
      epoch: 'e',
      revision: 2,
      total: 7,
    });
    expect(toBoardCountEvent({ kind: 'status', boardId: 'b', epoch: null, revision: null, state: 'STALE', reason: 'lag', total: null })).toEqual({
      kind: 'status',
      boardId: 'b',
      state: 'STALE',
      reason: 'lag',
    });
    expect(toBoardCountEvent({ kind: 'count', boardId: 'b', epoch: 'e', revision: 2, state: null, reason: null, total: null })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
