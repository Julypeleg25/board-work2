import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { Observable, Subject, type Subscriber } from 'rxjs';
import { BoardEvent, BoardQuery, boardQueryCacheKey } from '@herd/contract';
import { boardEventActions } from '../src/effects/herd-streams';
import { BoardsActions } from '../src/state/boards.actions';
import { SavedBoardsActions } from '../src/state/saved-boards.state';
import { countEventActions } from '../src/effects/herd-streams';
import type { BoardCountStreamEvent } from '@herd/contract';
import { createHerdSocket, HerdSocketClosedError } from '../src/transport/herd-socket';
import WebSocket, { WebSocketServer } from 'ws';
import { once } from 'node:events';
import { SubscriptionSet, type SubscriptionRequest } from '../src/subscriptions/subscription-set';

const request = (key: string, fingerprint = key): SubscriptionRequest => ({ key, fingerprint });

describe('runtime subscription ownership', () => {
  it('attempts every dispose teardown after one throws, with no active entries visible', () => {
    const closed: string[] = [];
    const set = new SubscriptionSet((item: SubscriptionRequest) => () => {
      expect(set.openKeys).toEqual([]);
      closed.push(item.key);
      if (item.key === 'a') throw new Error('close failed');
    });
    set.sync([request('a'), request('b')]);
    expect(() => set.dispose()).toThrow(AggregateError);
    expect(closed).toEqual(['a', 'b']);
    set.dispose();
  });
  it('rejects a permanent authorization socket close without automatic reconnect', async () => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing address');
    let connections = 0;
    server.on('connection', (peer) => {
      connections += 1;
      peer.close(4403, 'forbidden');
    });
    const socket = createHerdSocket(`ws://127.0.0.1:${address.port}`, {
      webSocketImpl: WebSocket,
      maxRetryDelayMs: 1,
    });
    try {
      await expect(socket.execute('query { ping }', {}, 'ping')).rejects.toBeInstanceOf(
        HerdSocketClosedError,
      );
      expect(connections).toBe(1);
    } finally {
      await socket.dispose();
      for (const peer of server.clients) peer.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('replaces count operations on reconnect and ignores old callbacks', () => {
    const requests = new Subject<
      readonly [
        {
          key: string;
          boardId: string;
          query: { herdEnvironment: 'LOCAL'; selection: {}; filters: {} };
          fingerprint: string;
          requestGeneration: number;
        },
      ]
    >();
    const reconnected$ = new Subject<void>();
    const sinks: Subscriber<BoardCountStreamEvent>[] = [];
    const events: BoardCountStreamEvent[] = [];
    const subscription = countEventActions(requests, {
      reconnected$,
      boardCount: () =>
        new Observable<BoardCountStreamEvent>((sink) => {
          sinks.push(sink);
        }),
    }).subscribe((action) => {
      if (action.type === SavedBoardsActions.countEventReceived.type)
        events.push((action as ReturnType<typeof SavedBoardsActions.countEventReceived>).event);
    });
    requests.next([
      {
        key: 'b',
        boardId: 'b',
        query: { herdEnvironment: 'LOCAL', selection: {}, filters: {} },
        fingerprint: 'count',
        requestGeneration: 1,
      },
    ]);
    reconnected$.next();
    sinks[0].next({ kind: 'count', boardId: 'b', epoch: 'old', revision: 1, total: 100 });
    expect(events).toEqual([]);
    sinks[1].next({ kind: 'count', boardId: 'b', epoch: 'new', revision: 1, total: 2 });
    expect(events).toHaveLength(1);
    subscription.unsubscribe();
  });
  it('detaches all removals and attempts every close and release even after failures', () => {
    const closed: string[] = [];
    const released: string[] = [];
    const set = new SubscriptionSet(
      (item: SubscriptionRequest) => () => {
        closed.push(item.key);
        expect(set.openKeys).toEqual([]);
        if (item.key === 'a') throw new Error('close failed');
      },
      (key) => {
        released.push(key);
        if (key === 'a') throw new Error('release failed');
      },
    );
    set.sync([request('a'), request('b')]);
    expect(() => set.sync([])).toThrow(AggregateError);
    expect(closed).toEqual(['a', 'b']);
    expect(released).toEqual(['a', 'b']);
    expect(set.openKeys).toEqual([]);
  });

  it('permits a later retry after synchronous open failure', () => {
    let failed = true;
    const close = vi.fn();
    const set = new SubscriptionSet(() => {
      if (failed) throw new Error('open failed');
      return close;
    });
    expect(() => set.sync([request('a')])).toThrow();
    expect(set.openKeys).toEqual([]);
    failed = false;
    set.sync([request('a')]);
    set.dispose();
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes a resource returned after synchronous dispose exactly once', () => {
    const close = vi.fn();
    const set = new SubscriptionSet(() => {
      set.dispose();
      return close;
    });
    set.sync([request('a')]);
    set.dispose();
    expect(close).toHaveBeenCalledOnce();
    expect(set.openKeys).toEqual([]);
  });

  it('does not resurrect subscriptions from a dispose teardown', () => {
    const closed = vi.fn();
    const open = vi.fn(() => () => {
      closed();
      set.sync([request('new')]);
    });
    const set = new SubscriptionSet(open);
    set.sync([request('a'), request('b')]);
    set.dispose();
    expect(open).toHaveBeenCalledTimes(2);
    expect(closed).toHaveBeenCalledTimes(2);
    expect(set.openKeys).toEqual([]);
  });

  it('closes detached old operations without closing a reentrant replacement', () => {
    const closed: string[] = [];
    const set = new SubscriptionSet((item: SubscriptionRequest) => () => {
      closed.push(item.fingerprint);
      if (item.fingerprint === 'old-a') set.sync([request('a', 'new-a')]);
    });
    set.sync([request('a', 'old-a'), request('b', 'old-b')]);
    set.sync([]);
    expect(closed).toEqual(['old-a', 'old-b']);
    expect(set.openKeys).toEqual(['a']);
    set.dispose();
    expect(closed).toEqual(['old-a', 'old-b', 'new-a']);
  });

  it('never relabels a late old subscription event as the new reconnect generation', () => {
    const query: BoardQuery = {
      herdEnvironment: 'LOCAL',
      selection: { eagleIds: ['01'] },
      filters: {},
      groupBy: [],
      sort: { field: 'EAGLE_ID', direction: 'ASC' },
      limit: 10000,
    };
    const requests = new Subject<
      readonly [
        { key: string; boardId: string; query: BoardQuery; fingerprint: string; requestGeneration: number },
      ]
    >();
    const reconnected$ = new Subject<void>();
    const sinks: Subscriber<BoardEvent>[] = [];
    const events: BoardEvent[] = [];
    const boardEvents = vi.fn(
      () =>
        new Observable<BoardEvent>((sink) => {
          sinks.push(sink);
        }),
    );
    const subscription = boardEventActions(requests, { boardEvents, reconnected$ }).subscribe((action) => {
      if (action.type === BoardsActions.boardEventReceived.type)
        events.push((action as ReturnType<typeof BoardsActions.boardEventReceived>).event);
    });
    requests.next([
      { key: 'b', boardId: 'b', query, fingerprint: boardQueryCacheKey(query), requestGeneration: 1 },
    ]);
    reconnected$.next();
    sinks[0].next({ kind: 'status', boardId: 'b', state: 'READY', reason: 'old-connection' });
    expect(events).toEqual([]);
    expect(boardEvents).toHaveBeenCalledTimes(2);
    sinks[1].next({ kind: 'status', boardId: 'b', state: 'READY', reason: 'new-connection' });
    expect(events).toHaveLength(1);
    subscription.unsubscribe();
  });
});
