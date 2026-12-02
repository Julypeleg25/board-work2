import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardState, EagleViewChange } from '@herd/contract';
import { QueryDependencyIndex, ChangeBatch } from '../src/registry/board-registry';
import { EntryRead, EntryUpdate, SharedQuery } from '../src/registry/shared-query';
import {
  DatabaseReadAdmission,
  ReadAdmissionOverloadedError,
} from '../src/consistency/database-read-admission';
import {
  EntitySubscriptionLimitError,
  EntityVersionSubscriptionRegistry,
} from '../src/eagles/entities/entity-version-subscriptions';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { SharedQueryRegistry } from '../src/registry/shared-query-registry';
import {
  createWebSocketOperationLimitHooks,
  WebSocketOperationLimits,
} from '../src/graphql/websocket-operation-limits';
import {
  WebSocketOutboundBufferLimits,
  installWebSocketOutboundLimits,
} from '../src/graphql/websocket-outbound-buffer-limits';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { StartupDatabaseSourceGuard } from '../src/consistency/database-source-guard';
import { BatchingStream } from '../src/graphql/batching-stream';

const fence = (lsn: bigint) => ({ lineage: 'L', lsn, observedOnStandby: false, xmax: 0n });
const batch = (lsn: bigint): ChangeBatch => ({
  tickId: 1,
  at: 0,
  requiredReadVisibility: fence(lsn),
  rows: [
    {
      seq: lsn,
      kind: 'eagle',
      eagleId: '1',
      op: 'update',
      impact: ['board-results'],
      keys: ['fox:1'],
    },
  ],
});
const read = (value: number, lsn: bigint): EntryRead<number> => ({
  value,
  databaseSourceId: 'L',
  lsn,
  keys: ['fox:1'],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
afterEach(() => vi.useRealTimers());

describe('Part 2 correctness barriers', () => {
  it('keeps lineage identity but rejects reads when authority freshness expires, then recovers without a reset', async () => {
    vi.useFakeTimers();
    let fail = false;
    const replicationState = {
      standby: false,
      lsn: 1n,
      systemId: 'S',
      timeline: 1,
      serverAddress: '127.0.0.1',
    };
    const guard = new StartupDatabaseSourceGuard(
      async () => {
        if (fail) throw new Error('authority unavailable');
        return replicationState;
      },
      100,
      undefined,
      200,
    );
    await guard.start();
    expect(guard.checkDatabaseSource(replicationState)).toBe('accepted');
    fail = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(guard.acceptedDatabaseSourceId).toBe('S/1');
    expect(guard.checkDatabaseSource(replicationState)).toBe('rejected');
    fail = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(guard.checkDatabaseSource(replicationState)).toBe('accepted');
    expect(guard.acceptedDatabaseSourceId).toBe('S/1');
    guard.stop();
  });

  function query(evaluate: (f, signal: AbortSignal) => Promise<EntryRead<number>>) {
    const updates: EntryUpdate<number>[] = [];
    const entry = new SharedQuery(
      'test',
      ['fox:1'],
      {
        minRefreshMs: 10,
        retryBaseMs: 10,
        retryMaxMs: 100,
        maxFailures: 2,
        idleTtlMs: 1000,
      },
      {
        evaluate,
        identity: String,
        registry: new QueryDependencyIndex(),
        latestRequiredReadVisibility: () => fence(1n),
        onClosed: () => undefined,
      },
    );
    entry.subscribe((update) => updates.push(update));
    return { entry, updates };
  }

  it('keeps changed and identical intermediate results STALE and on-demand waiters pending until the newest fence is covered', async () => {
    vi.useFakeTimers();
    const initial = deferred<EntryRead<number>>();
    const final = deferred<EntryRead<number>>();
    const evaluate = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(final.promise);
    const { entry, updates } = query(evaluate);
    const waiter = vi.fn();
    void entry.nextValue().then(waiter);
    entry.notify(batch(20n));
    initial.resolve(read(1, 10n));
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.at(-1)).toEqual({ kind: 'status', state: BoardState.STALE, reason: 'refresh_pending' });
    expect(entry.freshValue()).toBeUndefined();
    expect(waiter).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    final.resolve(read(1, 20n));
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.at(-1)).toEqual({ kind: 'status', state: BoardState.READY });
    expect(waiter).toHaveBeenCalledWith(1);
    entry.close();
  });

  it('waits for physical settlement through ten generation resets', async () => {
    vi.useFakeTimers();
    const old = deferred<EntryRead<number>>();
    const evaluate = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(read(2, 20n));
    const { entry, updates } = query(evaluate);
    for (let i = 0; i < 10; i++) entry.resetQueryResultsAndTrackedChanges();
    await vi.advanceTimersByTimeAsync(100);
    expect(evaluate).toHaveBeenCalledTimes(1);
    old.resolve(read(99, 10n));
    await vi.advanceTimersByTimeAsync(1);
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(updates.filter((u) => u.kind === 'value')).toEqual([expect.objectContaining({ value: 2 })]);
    entry.close();
  });

  it('records reconciliation for a broken consumer while healthy consumers and the cursor can progress', () => {
    const registry = new QueryDependencyIndex();
    const reconcile = vi.fn();
    const good = vi.fn();
    registry.register({
      keys: ['fox:1'],
      notify: () => {
        throw new Error('broken');
      },
      reconcile,
    });
    registry.register({ keys: ['fox:1'], notify: good });
    expect(registry.dispatch(batch(20n))).toBe(2);
    expect(reconcile).toHaveBeenCalledWith(batch(20n));
    expect(good).toHaveBeenCalled();
  });

  it('replays failed socket enqueues from the latest cached value without blocking healthy listeners or running SQL again', async () => {
    vi.useFakeTimers();
    const evaluate = vi.fn(async () => read(1, 1n));
    const { entry, updates } = query(evaluate);
    let fail = true;
    const received: EntryUpdate<number>[] = [];
    entry.subscribe((update) => {
      if (update.kind === 'value' && fail) throw new Error('enqueue failed');
      received.push(update);
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(updates).toContainEqual(expect.objectContaining({ kind: 'value', value: 1 }));
    fail = false;
    await vi.advanceTimersByTimeAsync(10);
    expect(received).toContainEqual(expect.objectContaining({ kind: 'value', value: 1 }));
    expect(evaluate).toHaveBeenCalledTimes(1);
    entry.notify(batch(2n));
    expect(updates.at(-1)).toMatchObject({
      kind: 'status',
      state: BoardState.STALE,
      reason: 'refresh_pending',
    });
    entry.close();
  });
});

describe('Part 2 finite work', () => {
  it('yields between sweep transactions without sleeping a full coalescing interval per chunk', async () => {
    vi.useFakeTimers();
    const tokens = vi.fn(async (_view, ids: string[]) => ({
      tokens: new Map(ids.map((id) => [id, 'new'])),
      lineage: 'L',
      lsn: 1n,
      snapshotVisibilityUpperBound: fence(1n),
    }));
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 1000, chunkSize: 1, maxPerConnection: { ROW: 10, CARD: 10, MAP: 10 } },
      { readEntityVersions: tokens, latestRequiredReadVisibility: () => fence(1n) },
    );
    const socket = {};
    registry.connect(socket, () => undefined);
    registry.updateSubscribedEntityIds(
      socket,
      ['1', '2', '3'].map((eagleId) => ({ eagleId, view: 'ROW' as const })),
      [],
    );
    await vi.advanceTimersByTimeAsync(5);
    expect(tokens).toHaveBeenCalledTimes(3);
    registry.dispose();
  });
  it('bounds item iterator backlog even when old interest IDs churn out of the registry', () => {
    const close = vi.fn();
    const stream = new BatchingStream<{ id: string }>((value) => value.id, close, {
      maxKeys: 2,
      maxBytes: 1024,
    });
    stream.queueChangedItems([{ id: 'old-1' }, { id: 'old-2' }]);
    expect(() => stream.queueChangedItems([{ id: 'new-3' }])).toThrow('capacity');
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('bounds reverse-index edges atomically on registration and preset rekey', () => {
    const index = new QueryDependencyIndex(3);
    const first = { keys: ['fox:1', 'fox:2'], notify: vi.fn() };
    const second = { keys: ['fox:1'], notify: vi.fn() };
    index.register(first);
    index.register(second);
    expect(index.dependencyEdges).toBe(3);
    expect(() => index.rekey(second, ['fox:2', 'fox:3'])).toThrow('index quota');
    expect(second.keys).toEqual(['fox:1']);
    index.unregister(first);
    index.rekey(second, ['fox:2', 'fox:3']);
    expect(index.dependencyEdges).toBe(2);
    index.unregister(second);
    expect(index.dependencyEdges).toBe(0);
  });

  it('reserves actual outbound sends pod-wide and cancels a stalled transport on a finite deadline', async () => {
    vi.useFakeTimers();
    const emitter = new EventEmitter();
    const callbacks: Array<() => void> = [];
    const socket = Object.assign(emitter, {
      bufferedAmount: 0,
      send: (_data, done: () => void) => callbacks.push(done),
      close: vi.fn(() => emitter.emit('close')),
      terminate: vi.fn(() => emitter.emit('close')),
    }) as unknown as WebSocket;
    const budget = new WebSocketOutboundBufferLimits(100);
    installWebSocketOutboundLimits(socket, 100, budget, 20);
    socket.send('x'.repeat(60), () => undefined);
    expect(budget.pendingBytes).toBe(60);
    expect(() => socket.send('x'.repeat(60), () => undefined)).toThrow('pod outbound');
    expect(budget.pendingBytes).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    const stalled = Object.assign(new EventEmitter(), {
      bufferedAmount: 0,
      send: () => undefined,
      close: vi.fn(),
      terminate: vi.fn(),
    }) as unknown as WebSocket;
    stalled.terminate = vi.fn(() => stalled.emit('close'));
    installWebSocketOutboundLimits(stalled, 100, budget, 20);
    stalled.send('x', () => undefined);
    await vi.advanceTimersByTimeAsync(20);
    expect(stalled.terminate).toHaveBeenCalled();
    expect(budget.pendingBytes).toBe(0);
  });

  it('rejects cached results at a byte plateau, releases memory on close and admits again', async () => {
    vi.useFakeTimers();
    const feed = { latestRequiredReadVisibility: () => fence(1n) } as ChangeJournalReader;
    const options = { minRefreshMs: 1, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 1, idleTtlMs: 10 };
    const registry = new SharedQueryRegistry(
      feed,
      { board: options, count: options, options, maxEntries: 100, maxResultBytes: 600 },
      {
        board: vi.fn(),
        options: vi.fn(),
        count: async () => read(1, 1n),
        onError: () => undefined,
      },
    );
    const countQuery = (id: string) => ({
      query: { herdEnvironment: 'LOCAL' as const, selection: { foxIds: [id] }, filters: {} },
    });
    const first = registry.openCount(countQuery('1'), () => undefined);
    const second = registry.openCount(countQuery('2'), () => undefined);
    const updates: EntryUpdate<number>[] = [];
    registry.openCount(countQuery('3'), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(0);
    expect(registry.stats().resultBytes).toBeLessThanOrEqual(600);
    expect(registry.stats().resultRefusals).toBe(1);
    expect(updates.at(-1)).toMatchObject({ state: 'FAILED', reason: 'result_budget_exceeded' });
    first();
    second();
    await vi.advanceTimersByTimeAsync(10);
    expect(updates.at(-1)).toMatchObject({ kind: 'value', value: 1 });
    registry.stop();
    expect(registry.stats().resultBytes).toBe(0);
  });

  it('closes an over-budget socket without blocking healthy socket deliveries', () => {
    const hooks = createWebSocketOperationLimitHooks(new WebSocketOperationLimits(10), undefined, 1024);
    const close = vi.fn();
    expect(() =>
      hooks.onNext({ extra: { socket: { bufferedAmount: 900, close } } }, {}, {}, { data: 'x'.repeat(200) }),
    ).toThrow('outbound budget');
    expect(close).toHaveBeenCalledWith(1013, expect.any(String));
    expect(() =>
      hooks.onNext({ extra: { socket: { bufferedAmount: 0, close: vi.fn() } } }, {}, {}, { data: 'small' }),
    ).not.toThrow();
  });

  it('rejects a 10k arrival storm at a finite queue and serves all work in FIFO order', async () => {
    vi.useFakeTimers(); // FIFO/admission test; elapsed host CPU time must not turn this into an expiry test
    const limiter = new DatabaseReadAdmission(1, { maxQueued: 8, maxQueueWaitMs: 1000 });
    const blocker = deferred<void>();
    const active = limiter.run(() => blocker.promise);
    const order: string[] = [];
    const normal = limiter.run(async () => {
      order.push('normal');
    });
    const following = Array.from({ length: 7 }, (_, i) =>
      limiter.run(async () => {
        order.push(`u${i}`);
      }),
    );
    const refused = await Promise.all(
      Array.from({ length: 10_000 }, () => limiter.run(async () => undefined).catch((e) => e)),
    );
    expect(refused.every((e) => e instanceof ReadAdmissionOverloadedError)).toBe(true);
    expect(limiter.queued).toBe(8);
    blocker.resolve();
    await Promise.all([active, normal, ...following]);
    expect(order.slice(0, 3)).toEqual(['normal', 'u0', 'u1']);
    expect(limiter.running).toBe(0);
  });

  it('admits interest atomically, chunks reads, retries a failed push and cleans reverse edges', async () => {
    vi.useFakeTimers();
    const tokens = vi.fn(async (_view, ids: string[]) => ({
      tokens: new Map(ids.map((id) => [id, 'new'])),
      lineage: 'L',
      lsn: 1n,
      snapshotVisibilityUpperBound: fence(1n),
    }));
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 10, maxEdges: 3, chunkSize: 1, maxPerConnection: { ROW: 5, CARD: 5, MAP: 5 } },
      { readEntityVersions: tokens, latestRequiredReadVisibility: () => fence(1n) },
    );
    const broken = {},
      healthy = {};
    const received: EagleViewChange[][] = [];
    let fail = true;
    registry.connect(broken, (changes) => {
      if (fail) throw new Error('push rejected');
      received.push(changes);
    });
    registry.connect(healthy, (changes) => received.push(changes));
    registry.updateSubscribedEntityIds(broken, [{ eagleId: '1', view: 'ROW' }], []);
    registry.updateSubscribedEntityIds(
      healthy,
      [
        { eagleId: '1', view: 'ROW' },
        { eagleId: '2', view: 'ROW' },
      ],
      [],
    );
    expect(() =>
      registry.updateSubscribedEntityIds(
        healthy,
        [{ eagleId: '3', view: 'ROW' }],
        [{ eagleId: '2', view: 'CARD' }],
      ),
    ).toThrow(EntitySubscriptionLimitError);
    expect(registry.subscriptionEdges).toBe(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(received.flat().map((c) => c.eagleId)).toEqual(['1']);
    fail = false;
    await vi.advanceTimersByTimeAsync(30);
    expect(tokens.mock.calls.every(([, ids]) => ids.length <= 1)).toBe(true);
    expect(received.flat().filter((c) => c.eagleId === '1')).toHaveLength(2);
    registry.disconnect(broken);
    registry.disconnect(healthy);
    expect(registry.subscriptionEdges).toBe(0);
    registry.dispose();
  });
});
