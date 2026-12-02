import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardRuntime } from '../src/board-runtime';
import type { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import type { ChangeBatch } from '../src/registry/board-registry';
import type { SharedQueryRegistry } from '../src/registry/shared-query-registry';
import { SelectedItemsStore } from '../src/registry/selected-items-store';
import type { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { EntityVersionSubscriptionRegistry } from '../src/eagles/entities/entity-version-subscriptions';
import type { DatabaseSourceGuard } from '../src/consistency/database-source-guard.types';
import { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import { DatabaseSourceRejectedError } from '../src/consistency/consistent-database-reader.errors';
import { EntityVersionUpdatesStream } from '../src/api/graphql/entity-version-updates-stream';
import { BoardResolver } from '../src/api/graphql/board.resolver';
import { loadServiceConfig } from '../src/config/service-config';
import { socketLifecycle } from '../src/graphql/socket-lifecycle';
import { StartupDatabaseSourceGuard } from '../src/consistency/database-source-guard';
import { EventEmitter } from 'node:events';
import { EagleViewsResolver } from '../src/api/graphql/eagle-views.resolver';
import type { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import type { ConsistentDatabaseReader } from '../src/consistency/consistent-database-reader';
import { ReadAbortedError } from '../src/consistency/consistent-database-reader.errors';

vi.mock('../src/metrics/board-metrics', () => ({ registerBoardMetrics: vi.fn() }));
afterEach(() => vi.useRealTimers());

const visibility = { databaseSourceId: 'L', lsn: 1n, xmax: 0n, observedOnStandby: false };
const batch: ChangeBatch = { tickId: 1, at: 1, rows: [], requiredReadVisibility: visibility };
function runtimeFixture() {
  let deliver!: (batch: ChangeBatch) => void;
  const detached: string[] = [];
  const stopListener = (name: string) => () => {
    detached.push(name);
  };
  const journal = {
    onBatch: vi.fn((listener: typeof deliver) => {
      deliver = listener;
      return stopListener('batch');
    }),
    onTransition: vi.fn(() => stopListener('health')),
    onPendingBoardUpdatesChange: vi.fn(() => stopListener('projection')),
    start: vi.fn(),
    stop: vi.fn(),
    isJournalTrackingAvailable: vi.fn(() => false),
  };
  const registry = {
    dispatch: vi.fn(),
    stop: vi.fn(),
    setChangeTrackingAvailable: vi.fn(),
    setPendingBoardUpdates: vi.fn(),
    resetQueryResultsAndTrackedChanges: vi.fn(),
  };
  const subscriptions = {
    onEntityDataChanged: vi.fn(),
    dispose: vi.fn(),
    disconnect: vi.fn(),
    resetEntityVersionsAndTrackedChanges: vi.fn(),
  };
  const guard = {
    acceptedDatabaseSourceId: 'L',
    isVerificationCurrent: vi.fn(() => true),
    onVerificationAvailabilityChange: vi.fn(() => stopListener('trust')),
    checkDatabaseSource: vi.fn(() => 'accepted'),
    start: vi.fn(async () => undefined),
    stop: vi.fn(),
  };
  const repair = { start: vi.fn(), close: vi.fn(async () => undefined) };
  const selectedItemsStore = new SelectedItemsStore(100000);
  const admission = new DatabaseReadAdmission(1);
  const runtime = new BoardRuntime(
    journal as unknown as ChangeJournalReader,
    registry as unknown as SharedQueryRegistry,
    selectedItemsStore,
    subscriptions as unknown as EntityVersionSubscriptionRegistry,
    guard as DatabaseSourceGuard,
    admission,
    repair as unknown as BoardDataUpdater,
  );
  return {
    runtime,
    journal,
    registry,
    subscriptions,
    guard,
    repair,
    detached,
    selectedItemsStore,
    admission,
    deliver: (value = batch) => deliver(value),
  };
}

describe('runtime trust and lifecycle', () => {
  it('starts once, propagates batch failures, and unsubscribes socket cleanup on shutdown', async () => {
    const setup = runtimeFixture();
    const firstStart = setup.runtime.onApplicationBootstrap();
    expect(setup.runtime.onApplicationBootstrap()).toBe(firstStart);
    await firstStart;
    expect(setup.guard.start).toHaveBeenCalledOnce();
    expect(setup.journal.start).toHaveBeenCalledOnce();
    expect(setup.repair.start).toHaveBeenCalledOnce();
    const failure = new Error('registry dispatch failed');
    setup.registry.dispatch.mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => setup.deliver()).toThrow(failure);
    expect(setup.subscriptions.onEntityDataChanged).not.toHaveBeenCalled();
    const socket = {};
    setup.selectedItemsStore.define(socket, { eagleIds: ['01'] });
    const release = vi.spyOn(setup.selectedItemsStore, 'release');
    socketLifecycle.closed(socket);
    expect(release).toHaveBeenCalledWith(socket);
    expect(setup.subscriptions.disconnect).toHaveBeenCalledWith(socket);
    release.mockImplementationOnce(() => {
      throw new Error('selection cleanup failed');
    });
    socketLifecycle.closed(socket);
    expect(setup.subscriptions.disconnect).toHaveBeenCalledTimes(2);
    const stopping = setup.runtime.onApplicationShutdown();
    expect(setup.runtime.onApplicationShutdown()).toBe(stopping);
    await stopping;
    socketLifecycle.closed(socket);
    expect(setup.subscriptions.disconnect).toHaveBeenCalledTimes(2);
    expect(setup.detached).toEqual(['projection', 'trust', 'health', 'batch']);
  });
  it('never accepts a changed timeline, even if the original primary history later reappears', async () => {
    vi.useFakeTimers();
    let timeline = 1;
    const guard = new StartupDatabaseSourceGuard(
      async () => ({ timeline, systemId: 'cluster', standby: false, lsn: 1n, serverAddress: null }),
      20,
    );
    await guard.start();
    expect(guard.acceptedDatabaseSourceId).toBe('cluster/1');
    timeline = 2;
    await vi.advanceTimersByTimeAsync(20);
    expect(guard.isVerificationCurrent()).toBe(false);
    expect(guard.acceptedDatabaseSourceId).toBe('cluster/1');
    timeline = 1;
    await vi.advanceTimersByTimeAsync(20);
    expect(guard.isVerificationCurrent()).toBe(false);
    guard.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects matching cached history when authority is untrusted, without requiring feed freshness', async () => {
    const setup = runtimeFixture();
    await setup.runtime.onApplicationBootstrap();
    setup.guard.isVerificationCurrent.mockReturnValue(false);
    expect(() => setup.deliver()).toThrow(DatabaseSourceRejectedError);
    expect(setup.registry.dispatch).not.toHaveBeenCalled();
    expect(setup.subscriptions.onEntityDataChanged).not.toHaveBeenCalled();
    setup.guard.isVerificationCurrent.mockReturnValue(true);
    setup.deliver();
    expect(setup.registry.dispatch).toHaveBeenCalledOnce();
    expect(setup.journal.isJournalTrackingAvailable).not.toHaveBeenCalled();
    expect(() =>
      setup.deliver({ ...batch, requiredReadVisibility: { ...visibility, databaseSourceId: 'foreign' } }),
    ).toThrow();
    await setup.runtime.onApplicationShutdown();
  });

  it('registers once and cleans all owners after bootstrap failure, then shuts down harmlessly', async () => {
    const setup = runtimeFixture();
    setup.repair.start.mockImplementation(() => {
      throw new Error('repair start failed');
    });
    const starting = setup.runtime.onApplicationBootstrap();
    expect(setup.runtime.onApplicationBootstrap()).toBe(starting);
    await expect(starting).rejects.toThrow('repair start failed');
    await setup.runtime.onApplicationShutdown();
    await setup.runtime.onApplicationShutdown();
    expect(setup.journal.onBatch).toHaveBeenCalledOnce();
    expect(setup.repair.close).toHaveBeenCalledOnce();
    expect(setup.journal.stop).toHaveBeenCalledOnce();
    expect(setup.guard.stop).toHaveBeenCalledOnce();
    expect(setup.registry.stop).toHaveBeenCalledOnce();
    expect(setup.subscriptions.dispose).toHaveBeenCalledOnce();
    expect(setup.detached.sort()).toEqual(['batch', 'health', 'projection', 'trust']);
  });

  it('cleans listeners installed before a registration throws and isolates stop failures', async () => {
    const setup = runtimeFixture();
    setup.journal.onPendingBoardUpdatesChange.mockImplementation(() => {
      throw new Error('registration failed');
    });
    setup.journal.stop.mockImplementation(() => {
      throw new Error('stop failed');
    });
    await expect(setup.runtime.onApplicationBootstrap()).rejects.toThrow(AggregateError);
    expect(setup.guard.stop).toHaveBeenCalledOnce();
    expect(setup.registry.stop).toHaveBeenCalledOnce();
    expect(setup.subscriptions.dispose).toHaveBeenCalledOnce();
    expect(setup.detached.sort()).toEqual(['batch', 'health', 'trust']);
  });

  it('waits for starting history before shutdown and never starts feed or repair afterward', async () => {
    const setup = runtimeFixture();
    let ready!: () => void;
    setup.guard.start.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          ready = resolve;
        }),
    );
    const starting = setup.runtime.onApplicationBootstrap();
    const stopping = setup.runtime.onApplicationShutdown();
    ready();
    await Promise.all([starting, stopping]);
    expect(setup.journal.start).not.toHaveBeenCalled();
    expect(setup.repair.start).not.toHaveBeenCalled();
    expect(setup.guard.stop).toHaveBeenCalledOnce();
  });

  it('removes the old Patroni configuration path instead of silently accepting automatic switching', () => {
    expect(() =>
      loadServiceConfig({ HERD_PG_URL: 'postgres://unused/lab', HERD_PATRONI_URL: 'https://unused' }),
    ).toThrow('pinned history');
  });
});

describe('entity refresh ownership', () => {
  it('cancels a one-shot entity read on transport close and removes its listener', async () => {
    const connection = new EventEmitter();
    let signal!: AbortSignal;
    const reader = {
      read: (_visibility, _work, options: { signal: AbortSignal }) => {
        signal = options.signal;
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new ReadAbortedError('cancelled')), { once: true }),
        );
      },
    };
    const resolver = new EagleViewsResolver(
      {} as EagleViewsRepository,
      { publishedVersionReadVisibility: () => undefined } as EntityVersionSubscriptionRegistry,
      reader as unknown as ConsistentDatabaseReader,
      loadServiceConfig({ HERD_PG_URL: 'postgres://unused/lab' }),
    );
    const pending = resolver.eaglesByIds(['01'], { connection });
    const rejected = expect(pending).rejects.toMatchObject({ extensions: { code: 'ABORTED' } });
    expect(connection.listenerCount('close')).toBe(1);
    connection.emit('close');
    await rejected;
    expect(signal.aborted).toBe(true);
    expect(connection.listenerCount('close')).toBe(0);
  });

  it('stops unhealthy-source retries at the last disconnect and resumes when a watcher returns', async () => {
    vi.useFakeTimers();
    let healthy = false;
    const read = vi.fn(async () => ({
      entityVersions: new Map([['01', 'v1']]),
      databaseSourceId: 'L',
      lsn: 1n,
      snapshotVisibilityUpperBound: visibility,
    }));
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 10, maxPerConnection: 10 },
      {
        isChangeTrackingAvailable: () => healthy,
        latestRequiredReadVisibility: () => visibility,
        readEntityVersions: read,
      },
    );
    const socket = {};
    registry.connect(socket, new EntityVersionUpdatesStream(() => undefined));
    registry.updateSubscribedEntityIds(socket, [{ id: '01', version: 'old' }], []);
    await vi.advanceTimersByTimeAsync(201);
    expect(vi.getTimerCount()).toBe(1);
    registry.disconnect(socket);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(read).not.toHaveBeenCalled();
    healthy = true;
    const delivery = new EntityVersionUpdatesStream(() => undefined);
    const push = vi.spyOn(delivery, 'push');
    registry.connect(socket, delivery);
    registry.updateSubscribedEntityIds(socket, [{ id: '01', version: 'old' }], []);
    await vi.advanceTimersByTimeAsync(1);
    expect(push).toHaveBeenCalledWith([{ id: '01', version: 'v1' }]);
    registry.dispose();
  });

  it('rejects a duplicate stream and does not let it disconnect the active stream', () => {
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 10, maxPerConnection: 10 },
      {
        latestRequiredReadVisibility: () => undefined,
        readEntityVersions: vi.fn(),
      },
    );
    const socket = {};
    const old = new EntityVersionUpdatesStream(() => undefined);
    const current = new EntityVersionUpdatesStream(() => undefined);
    registry.connect(socket, old);
    expect(() => registry.connect(socket, current)).toThrow('already active');
    registry.disconnect(socket, current);
    expect(registry.connectionCount).toBe(1);
    registry.disconnect(socket, old);
    expect(registry.connectionCount).toBe(0);
    registry.dispose();
  });

  it('drains a coalesced backlog in bounded batches without losing pending keys', async () => {
    const close = vi.fn();
    const stream = new EntityVersionUpdatesStream(close);
    stream.push(['a', 'b', 'c', 'd'].map((id) => ({ id, version: 'old' })));
    stream.push([{ id: 'b', version: 'new' }]);
    const first = (await stream.next()).value!;
    expect(first).toEqual([
      { id: 'a', version: 'old' },
      { id: 'c', version: 'old' },
      { id: 'd', version: 'old' },
      { id: 'b', version: 'new' },
    ]);
    await stream.return();
    expect(close).toHaveBeenCalledOnce();
  });

  it('releases a board selection lease even when its shared subscription teardown throws', async () => {
    const store = new SelectedItemsStore(100000);
    const release = vi.fn(() => {
      throw new Error('unsubscribe failed');
    });
    const registry = { openBoard: () => release } as unknown as SharedQueryRegistry;
    const resolver = new BoardResolver(registry, store, {} as ChangeJournalReader);
    const stream = resolver.subscribeToBoardResults({}, 'board', {
      herdEnvironment: 'LOCAL',
      selection: { eagleIds: ['01'] },
      groupBy: [],
    });
    expect(store.bytes).toBeGreaterThan(0);
    await expect(stream.return!()).rejects.toThrow();
    expect(store.bytes).toBe(0);
  });
});
