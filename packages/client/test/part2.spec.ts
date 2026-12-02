import { createEagleViewCache, getCachedEagleView } from '../src/eagle-views/eagle-view-cache';
import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BoardQuery,
  BoardResult,
  boardCountCacheKey,
  countQueryOf,
  boardQueryCacheKey,
} from '@herd/contract';
import { of, Subject, throwError } from 'rxjs';
import { BoardEvent } from '@herd/contract';
import { Client } from 'graphql-ws';
import {
  BoardsActions,
  boardsFeature,
  initialBoardsState,
  initialSavedBoardsState,
  savedBoardsFeature,
  SavedBoardsActions,
  SubscriptionSet,
  withSubscriptionRecovery,
  HerdGraphQLError,
  boardEventActions,
  GraphqlWsSocket,
  EagleVersionSubscriptionSync,
  EagleViewsActions,
  initialEagleViewsState,
} from '../src';

const query = (id: string): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: { foxIds: [id] },
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 10,
});
const result: BoardResult = {
  total: 30,
  limit: 10,
  truncated: true,
  eagleIds: ['1'],
  rootGroupIds: [],
  groups: {},
};
afterEach(() => vi.useRealTimers());

describe('Part 2 request identity', () => {
  it('retains cached map data as stale and backs off after pod interest refusal', async () => {
    vi.useFakeTimers();
    const setInterest = vi
      .fn()
      .mockRejectedValueOnce(new HerdGraphQLError('quota', ['INTEREST_QUOTA_EXCEEDED']))
      .mockResolvedValue(1);
    const dispatch = vi.fn();
    const sync = new EagleVersionSubscriptionSync(
      { updateVersionSubscriptions: setInterest, fetchEagles: vi.fn() },
      dispatch,
      { retryDelayMs: 10 },
    );
    const wanted = new Map([['MAP' as const, new Set(['1'])]]);
    const cache = {
      ...initialEagleViewsState,
      MAP: createEagleViewCache({ '1': { token: 'old', data: { keep: true }, stale: false } }),
    };
    sync.update(wanted, cache);
    await vi.advanceTimersByTimeAsync(0);
    expect(dispatch).toHaveBeenCalledWith(EagleViewsActions.allMarkedStale());
    sync.update(wanted, cache);
    await vi.advanceTimersByTimeAsync(999);
    expect(setInterest).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(setInterest).toHaveBeenCalledTimes(2);
    expect(getCachedEagleView(cache.MAP, '1').data).toEqual({ keep: true });
    sync.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects queued events across reconnect while replacing the old operation', () => {
    const opened = BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query: query('A') });
    let state = boardsFeature.reducer(initialBoardsState, opened);
    const wire = new Subject<BoardEvent>();
    const reconnected$ = new Subject<void>();
    const boardEvents = vi.fn(() => wire);
    let queued: ReturnType<typeof BoardsActions.boardEventReceived> | undefined;
    const subscription = boardEventActions(
      of([
        {
          key: 'b',
          boardId: 'b',
          query: query('A'),
          fingerprint: boardQueryCacheKey(query('A')),
          requestGeneration: opened.requestGeneration,
        },
      ]),
      { boardEvents, reconnected$ },
    ).subscribe((action) => {
      if (action.type === BoardsActions.boardEventReceived.type)
        queued = action as ReturnType<typeof BoardsActions.boardEventReceived>;
      state = boardsFeature.reducer(state, action);
    });
    wire.next({ kind: 'snapshot', boardId: 'b', epoch: 'old', revision: 2, result });
    const old = queued!;
    reconnected$.next();
    expect(state.boards['b'].state).toBe('STALE');
    expect(boardsFeature.reducer(state, old)).toBe(state);
    wire.next({
      kind: 'snapshot',
      boardId: 'b',
      epoch: 'new',
      revision: 1,
      result,
      state: 'STALE',
      reason: 'refresh_pending',
    });
    expect(state.boards['b']).toMatchObject({ epoch: 'new', state: 'STALE' });
    expect(boardEvents).toHaveBeenCalledTimes(2);
    subscription.unsubscribe();
  });

  it('disposes pending socket operations and request timers immediately', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const client = { subscribe: () => cancel, dispose: vi.fn() } as unknown as Client;
    const socket = new GraphqlWsSocket(client, new Subject<void>());
    const failed = vi.fn();
    socket.subscribe('subscription { x }', {}, 'x').subscribe({ error: failed });
    const request = socket.execute('query { x }', {}, 'x');
    const rejected = expect(request).rejects.toMatchObject({ codes: ['ABORTED'] });
    await socket.dispose();
    await rejected;
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ codes: ['ABORTED'] }));
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects delayed A→B→A snapshots/status and saved acknowledgements, including close/reopen and id reuse', () => {
    const open = BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query: query('A') });
    let boards = boardsFeature.reducer(initialBoardsState, open);
    let saved = savedBoardsFeature.reducer(initialSavedBoardsState, open);
    const old = { requestGeneration: open.requestGeneration, fingerprint: boardQueryCacheKey(query('A')) };
    const snapshot = BoardsActions.boardEventReceived({
      ...old,
      event: { kind: 'snapshot', boardId: 'b', epoch: 'old', revision: 99, result },
    });
    const status = BoardsActions.boardEventReceived({
      ...old,
      event: { kind: 'status', boardId: 'b', state: 'READY' },
    });
    for (const action of [
      BoardsActions.boardQueryChanged({ boardId: 'b', query: query('B') }),
      BoardsActions.boardQueryChanged({ boardId: 'b', query: query('A') }),
    ]) {
      boards = boardsFeature.reducer(boards, action);
      saved = savedBoardsFeature.reducer(saved, action);
    }
    for (const action of [snapshot, status]) {
      expect(boardsFeature.reducer(boards, action)).toBe(boards);
      expect(savedBoardsFeature.reducer(saved, action)).toBe(saved);
    }
    const current = boards.boards['b'];
    const valid = BoardsActions.boardEventReceived({
      requestGeneration: current.requestGeneration,
      fingerprint: current.fingerprint,
      event: { kind: 'snapshot', boardId: 'b', epoch: 'new', revision: 1, result },
    });
    expect(boardsFeature.reducer(boards, valid).boards['b'].result).toBe(result);
    expect(savedBoardsFeature.reducer(saved, valid).boards['b'].acknowledgedTotal).toBe(30);
    boards = boardsFeature.reducer(boards, BoardsActions.boardClosed({ boardId: 'b' }));
    boards = boardsFeature.reducer(
      boards,
      BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query: query('A') }),
    );
    expect(boardsFeature.reducer(boards, valid)).toBe(boards);
  });

  it('guards closed counts by generation, fingerprint and epoch/revision', () => {
    let state = savedBoardsFeature.reducer(
      initialSavedBoardsState,
      BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query: query('A') }),
    );
    const close = BoardsActions.boardClosed({ boardId: 'b' });
    state = savedBoardsFeature.reducer(state, close);
    const identity = {
      requestGeneration: close.requestGeneration,
      fingerprint: boardCountCacheKey(countQueryOf(query('A'))),
    };
    const count = (revision: number, total: number) =>
      SavedBoardsActions.countEventReceived({
        ...identity,
        event: { kind: 'count', boardId: 'b', epoch: 'e', revision, total },
      });
    state = savedBoardsFeature.reducer(state, count(2, 30));
    expect(savedBoardsFeature.reducer(state, count(1, 99))).toBe(state);
    state = savedBoardsFeature.reducer(
      state,
      BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'B', query: query('A') }),
    );
    state = savedBoardsFeature.reducer(state, BoardsActions.boardClosed({ boardId: 'b' }));
    expect(savedBoardsFeature.reducer(state, count(100, 99))).toBe(state);
    expect(
      savedBoardsFeature.reducer(
        state,
        SavedBoardsActions.countEventReceived({
          ...identity,
          event: { kind: 'status', boardId: 'b', state: 'READY' },
        }),
      ),
    ).toBe(state);
  });

  it('installs an operation guard before synchronous emission and invalidates it before closing', () => {
    const guards: Array<() => boolean> = [];
    const closed: boolean[] = [];
    const set = new SubscriptionSet((request, current) => {
      expect(current()).toBe(true);
      guards.push(current);
      return () => {
        closed.push(current());
      };
    });
    set.sync([{ key: 'b', fingerprint: 'A', requestGeneration: 1 }]);
    set.sync([{ key: 'b', fingerprint: 'A', requestGeneration: 2 }]);
    expect(guards.map((guard) => guard())).toEqual([false, true]);
    set.dispose();
    expect(closed).toEqual([false, false]);
  });

  it('stops permanent request retries while allowing a corrected operation', async () => {
    vi.useFakeTimers();
    const open = vi.fn(() => throwError(() => new HerdGraphQLError('invalid', ['BAD_USER_INPUT'])));
    const loss = vi.fn();
    withSubscriptionRecovery(open, loss, { baseDelayMs: 10 }).subscribe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(open).toHaveBeenCalledTimes(1);
    expect(loss).toHaveBeenCalledWith('invalid', 'FAILED');
    const received = vi.fn();
    const subscription = withSubscriptionRecovery(() => of(1), loss).subscribe(received);
    expect(received).toHaveBeenCalledWith(1);
    subscription.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });
});
