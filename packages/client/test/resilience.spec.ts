import { createEagleViewCache } from '../src/eagle-views/eagle-view-cache';
import { withCurrentRequest } from './current-request';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Action } from '@ngrx/store';
import { BehaviorSubject, Observable, of, Subject, throwError } from 'rxjs';
import {
  BoardQuery,
  EagleView,
  EagleViewChange,
  EagleViewData,
  EagleViewRef,
  interestAckSchema,
} from '@herd/contract';
import { Client } from 'graphql-ws';
import { HerdSocketClosedError } from '../src/transport/herd-socket';
import { retryDisposition } from '../src/subscriptions/retry-policy';
import {
  boardEventActions,
  BoardsActions,
  boardsFeature,
  EntityVersionSubscriptionApi,
  EagleVersionSubscriptionSync,
  eagleViewActions,
  EagleViewsActions,
  EagleViewsState,
  FetchedViews,
  GraphqlWsSocket,
  HerdGraphQLError,
  initialBoardsState,
  initialEagleViewsState,
  INTEREST_REQUIRES_SUBSCRIPTION,
  InterestRequest,
  withSubscriptionRecovery,
  WantedEagleViews,
} from '../src';

const wanted = (entries: Array<[EagleView, string[]]>): WantedEagleViews =>
  new Map(entries.map(([view, ids]) => [view, new Set(ids)]));

describe('WebSocket close protocol boundary', () => {
  it('classifies actual contract failures without trusting an arbitrary error name', () => {
    const invalid = interestAckSchema.safeParse({ watched: -1 });
    expect(invalid.success).toBe(false);
    if (!invalid.success) expect(retryDisposition(invalid.error)).toBe('PERMANENT_INPUT');
    expect(retryDisposition(Object.assign(new Error('network failure'), { name: 'ZodError' }))).toBe(
      'RETRYABLE_NETWORK',
    );
  });
  it.each([4400, 4401, 4403, 4406, 4409, 4429])('keeps permanent close %i out of retry loops', (code) => {
    expect(retryDisposition(new HerdSocketClosedError(code, 'closed'))).toBe('PERMANENT_INPUT');
  });
  it('separates server overload from reconnectable network or extension closures', () => {
    expect(retryDisposition(new HerdSocketClosedError(1013, 'busy'))).toBe('ADMISSION_BACKOFF');
    for (const code of [1000, 1001, 1006, 4408, 4499])
      expect(retryDisposition(new HerdSocketClosedError(code, 'closed'))).toBe('RETRYABLE_NETWORK');
  });
});
const rowData = (eagleId: string, token: string): EagleViewData => ({
  eagleId,
  view: 'ROW',
  token,
  data: {},
});
const cacheWith = (entries: Record<string, string>): EagleViewsState => ({
  ...initialEagleViewsState,
  ROW: createEagleViewCache(
    Object.fromEntries(Object.entries(entries).map(([id, token]) => [id, { token, data: {}, stale: false }])),
  ),
});

interface Call {
  add: InterestRequest[];
  remove: EagleViewRef[];
  resolve: (watched: number) => void;
  reject: (error) => void;
}

/** setInterest calls stay pending until the test settles them. */
function controlledApi(tokens: Record<string, string> = {}) {
  const calls: Call[] = [];
  const fetches: Array<{ ids: string[]; resolve: (r: FetchedViews) => void }> = [];
  const api: EntityVersionSubscriptionApi = {
    fetchEagles: (_view, ids) => new Promise((resolve) => fetches.push({ ids: [...ids], resolve })),
    updateVersionSubscriptions: (add, remove) =>
      new Promise((resolve, reject) => calls.push({ add: [...add], remove: [...remove], resolve, reject })),
  };
  const answer = (index: number) =>
    fetches[index].resolve({
      views: fetches[index].ids.filter((id) => tokens[id]).map((id) => rowData(id, tokens[id])),
      failedIds: [],
    });
  return { api, calls, fetches, answer };
}

describe('EagleInterestSync failure handling', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const flush = () => vi.advanceTimersByTimeAsync(0);

  it('keeps the removes of a transiently refused request and resends them (NGRX-02)', async () => {
    const { api, calls } = controlledApi();
    const sync = new EagleVersionSubscriptionSync(api, () => undefined, { retryDelayMs: 100 });
    const cache = cacheWith({ e1: 't1', e2: 't2' });
    sync.update(wanted([['ROW', ['e1', 'e2']]]), cache);
    calls[0].resolve(2);
    await flush();

    sync.update(wanted([['ROW', ['e2']]]), cache); // e1 scrolled away
    calls[1].reject(new HerdGraphQLError('source temporarily unavailable', ['INTERNAL_SERVER_ERROR']));
    await flush();
    await vi.advanceTimersByTimeAsync(100); // resync after the backoff
    expect(calls[2].remove).toEqual([{ eagleId: 'e1', view: 'ROW' }]);
  });

  it('caps retries for a missing eagleChanges subscription instead of looping forever (NGRX-04)', async () => {
    const { api, calls } = controlledApi();
    const sync = new EagleVersionSubscriptionSync(api, () => undefined, {
      retryDelayMs: 10,
      maxSubscriptionRetries: 3,
    });
    sync.update(wanted([['ROW', ['e1']]]), cacheWith({ e1: 't1' }));
    for (let i = 0; i < 4; i += 1) {
      calls[i].reject(new HerdGraphQLError('subscribe first', [INTEREST_REQUIRES_SUBSCRIPTION]));
      await vi.advanceTimersByTimeAsync(10 * (i + 1));
    }
    // After 3 quick resends the sync backs off: no fifth request within the next 10 ms.
    const before = calls.length;
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.length).toBe(before);
  });

  it('retries a failed fetch after a backoff (NGRX-05)', async () => {
    const fetched: string[][] = [];
    let fail = true;
    const api: EntityVersionSubscriptionApi = {
      fetchEagles: async (_view, ids) => {
        fetched.push([...ids]);
        if (fail) {
          fail = false;
          return { views: [], failedIds: [...ids] };
        }
        return { views: [rowData('e1', 't1')], failedIds: [] };
      },
      updateVersionSubscriptions: async (add) => add.length,
    };
    const actions: Action[] = [];
    const sync = new EagleVersionSubscriptionSync(api, (a) => actions.push(a), { retryDelayMs: 50 });
    sync.update(wanted([['ROW', ['e1']]]), initialEagleViewsState);
    await flush();
    await vi.advanceTimersByTimeAsync(50);
    expect(fetched).toEqual([['e1'], ['e1']]);
    expect(actions).toContainEqual(EagleViewsActions.viewsReceived({ views: [rowData('e1', 't1')] }));
  });

  it('does not cache a view whose eagle scrolled away while it was being fetched (NGRX-06)', async () => {
    const { api, fetches, answer } = controlledApi({ e1: 't1' });
    const actions: Action[] = [];
    const sync = new EagleVersionSubscriptionSync(api, (a) => actions.push(a));
    sync.update(wanted([['ROW', ['e1']]]), initialEagleViewsState);
    sync.update(wanted([]), initialEagleViewsState); // gone before the fetch returns
    answer(0);
    await flush();
    expect(fetches).toHaveLength(1);
    expect(actions.some((a) => a.type === EagleViewsActions.viewsReceived.type)).toBe(false);
  });

  it('ignores the outcome of a request sent before a reset (NGRX-07)', async () => {
    const { api, calls } = controlledApi();
    const sync = new EagleVersionSubscriptionSync(api, () => undefined, { retryDelayMs: 10 });
    sync.update(wanted([['ROW', ['e1']]]), cacheWith({ e1: 't1' }));
    sync.reset(); // the socket was replaced while calls[0] is in flight
    calls[0].reject(new HerdGraphQLError('subscribe first', [INTEREST_REQUIRES_SUBSCRIPTION]));
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toHaveLength(1); // nothing resent for the old socket
  });

  it('registers an absent eagle without a token and fetches it when the server reports it (NGRX-08)', async () => {
    const tokens: Record<string, string> = {};
    const { api, calls, fetches, answer } = controlledApi(tokens);
    const sync = new EagleVersionSubscriptionSync(api, () => undefined);
    sync.update(wanted([['ROW', ['e9']]]), initialEagleViewsState);
    answer(0); // not found
    await flush();
    expect(calls[0].add).toEqual([{ eagleId: 'e9', view: 'ROW', token: null }]);
    calls[0].resolve(1);
    tokens['e9'] = 'new';
    sync.changesReceived([{ eagleId: 'e9', view: 'ROW', token: 'new' }]);
    await flush();
    expect(fetches).toHaveLength(2);
  });
});

describe('resilient streams (NGRX-04)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reopens a stream that errors or completes, reporting each loss, with a capped backoff', async () => {
    let opened = 0;
    const losses: string[] = [];
    const received: number[] = [];
    const subscription = withSubscriptionRecovery(
      () => {
        opened += 1;
        return opened === 1 ? throwError(() => new Error('socket closed (4500)')) : of(opened);
      },
      (reason) => losses.push(reason),
      { baseDelayMs: 100, maxDelayMs: 200, random: () => 1 },
    ).subscribe((value) => received.push(value));
    await vi.advanceTimersByTimeAsync(100); // retry after the error
    await vi.advanceTimersByTimeAsync(100); // reopen after the completion
    subscription.unsubscribe();
    expect(losses[0]).toContain('4500');
    expect(losses).toContain('the server ended the stream');
    expect(received).toEqual([2, 3]);
  });

  it('reports a board as STALE while its stream is reopened', async () => {
    const query = {
      herdEnvironment: 'LOCAL',
      selection: { wolfIds: ['w'] },
      filters: {},
      groupBy: [],
      sort: { field: 'EAGLE_ID', direction: 'ASC' },
      limit: 5,
    } as BoardQuery;
    const actions: Action[] = [];
    const subscription = boardEventActions(
      of([{ key: 'b1', boardId: 'b1', query, fingerprint: 'f' }]),
      { boardEvents: () => throwError(() => new Error('boom')) },
      { baseDelayMs: 1000 },
    ).subscribe((a) => actions.push(a));
    await vi.advanceTimersByTimeAsync(0);
    subscription.unsubscribe();
    expect(actions.find((action) => action.type === BoardsActions.boardEventReceived.type)).toMatchObject({
      requestGeneration: undefined,
      fingerprint: 'f',
      operationGeneration: expect.any(Number),
      event: { kind: 'status', boardId: 'b1', state: 'STALE', reason: 'boom' },
    });
  });

  it('starts the item sync over when the eagleChanges feed is re-established', async () => {
    let opens = 0;
    const feed = (): Observable<EagleViewChange[]> => {
      opens += 1;
      return opens === 1 ? throwError(() => new Error('lost')) : new Subject<EagleViewChange[]>();
    };
    const actions: Action[] = [];
    const subscription = eagleViewActions(
      of(wanted([])),
      new BehaviorSubject(initialEagleViewsState),
      {
        eagleChanges: feed,
        fetchEagles: async () => ({ views: [], failedIds: [] }),
        updateVersionSubscriptions: async () => 0,
        reconnected$: new Subject<void>(),
      },
      { baseDelayMs: 10 },
    ).subscribe((a) => actions.push(a));
    await vi.advanceTimersByTimeAsync(10);
    subscription.unsubscribe();
    expect(actions).toContainEqual(EagleViewsActions.allMarkedStale());
  });
});

describe('stream epochs (SVC-01)', () => {
  it('accepts a snapshot of a new server stream even when its revision is lower', () => {
    const query = {
      herdEnvironment: 'LOCAL',
      selection: {},
      filters: {},
      groupBy: [],
      sort: { field: 'EAGLE_ID', direction: 'ASC' },
      limit: 5,
    } as BoardQuery;
    const result = (total: number) => ({
      total,
      limit: 5,
      truncated: false,
      eagleIds: [],
      rootGroupIds: [],
      groups: {},
    });
    let state = withCurrentRequest(boardsFeature.reducer)(
      initialBoardsState,
      BoardsActions.boardOpened({ boardId: 'b', rootLabel: 'b', query }),
    );
    const snapshot = (epoch: string, revision: number, total: number) =>
      BoardsActions.boardEventReceived({
        event: { kind: 'snapshot', boardId: 'b', epoch, revision, result: result(total) },
      });
    state = withCurrentRequest(boardsFeature.reducer)(state, snapshot('pod-a', 7, 1));
    state = withCurrentRequest(boardsFeature.reducer)(state, snapshot('pod-a', 6, 99)); // older revision of the same stream: ignored
    expect(state.boards['b'].result?.total).toBe(1);
    state = withCurrentRequest(boardsFeature.reducer)(state, snapshot('pod-b', 1, 2)); // reconnected to another pod
    expect(state.boards['b']).toMatchObject({ epoch: 'pod-b', revision: 1, result: { total: 2 } });
  });
});

describe('GraphqlWsSocket requests (NGRX-03, NGRX-11)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('rejects synchronous completion cleanup failure instead of losing ownership', async () => {
    const cleanupError = new Error('cleanup failed');
    const client = {
      subscribe: (_payload, sink: { next: (value) => void; complete: () => void }) => {
        sink.next({ data: { value: false } });
        sink.complete();
        return () => {
          throw cleanupError;
        };
      },
      dispose: () => undefined,
    } as unknown as Client;
    const socket = new GraphqlWsSocket(client, new Subject());
    await expect(socket.execute('query', {}, 'value')).rejects.toBe(cleanupError);
    expect(vi.getTimerCount()).toBe(0);
    await socket.dispose();
  });

  it('settles cancellation even if subscription cleanup throws and still disposes the client', async () => {
    const cleanupError = new Error('cleanup failed');
    const disposalError = new Error('socket cleanup failed');
    const disposeClient = vi.fn();
    const client = {
      subscribe: () => () => {
        throw cleanupError;
      },
      dispose: disposeClient,
    } as unknown as Client;
    const socket = new GraphqlWsSocket(client, new Subject(), undefined, 1000, () => {
      throw disposalError;
    });
    const request = socket.execute('query', {}, 'value');
    const rejected = expect(request).rejects.toMatchObject({
      codes: ['ABORTED'],
      cause: { errors: [expect.objectContaining({ codes: ['ABORTED'] }), cleanupError] },
    });
    const closing = socket.dispose();
    expect(socket.dispose()).toBe(closing);
    await expect(closing).rejects.toMatchObject({ errors: [disposalError] });
    await rejected;
    expect(disposeClient).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  const fakeClient = (respond: (sink: { next: (r) => void; complete: () => void }) => void) =>
    ({
      subscribe: (_payload, sink: { next: (r) => void; complete: () => void }) => {
        respond(sink);
        return () => undefined;
      },
      dispose: () => undefined,
    }) as unknown as Client;

  it('fails a request that gets no answer within the timeout', async () => {
    const socket = new GraphqlWsSocket(
      fakeClient(() => undefined),
      new Subject(),
      undefined,
      1000,
    );
    const pending = socket.execute('query', {}, 'eagles');
    const outcome = expect(pending).rejects.toMatchObject({ codes: ['TIMEOUT'] });
    await vi.advanceTimersByTimeAsync(1000);
    await outcome;
  });

  it('treats a missing field as an error, never as undefined', async () => {
    const socket = new GraphqlWsSocket(
      fakeClient((sink) => {
        sink.next({ data: null });
        sink.complete();
      }),
      new Subject(),
    );
    await expect(socket.execute('mutation', {}, 'setEagleInterest')).rejects.toMatchObject({
      codes: ['MISSING_FIELD'],
    });
  });
});
