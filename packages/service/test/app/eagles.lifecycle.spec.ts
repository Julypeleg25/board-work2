import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EaglesLifecycle } from '../../src/app/eagles.lifecycle';
import { registerEaglesMetrics } from '../../src/app/eagles.metrics';
import type { SharedQueryRegistry } from '../../src/board/shared-queries/shared-query-registry';
import type { DatabaseChangeMonitor } from '../../src/database/change-log/database-change-monitor';
import type { DatabaseChangeMonitorListeners } from '../../src/database/change-log/database-change-monitor.types';
import type { EagleSyncQueueMonitor } from '../../src/database/eagle-sync-queue/eagle-sync-queue-monitor';
import type { EntityVersionSubscriptions } from '../../src/eagles/entities/entity-version-subscriptions';
import { flushPromises } from '../helpers/mock-database';
import { createChange, createNotification } from '../helpers/test-data';

vi.mock('../../src/app/eagles.metrics', () => ({ registerEaglesMetrics: vi.fn() }));

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((resolvePromise) => (resolve = resolvePromise));

  return { promise, resolve };
};

const createLifecycle = () => {
  const stopped = {
    polling: createDeferred(),
    syncQueueStats: createDeferred(),
    entitySubscriptions: createDeferred(),
  };
  const databaseChangeMonitor = {
    start: vi.fn((_listeners: DatabaseChangeMonitorListeners) => stopped.polling.promise),
  };
  const sharedQueryRegistry = {
    notifyAffectedQueries: vi.fn(),
    resumePendingQueryFetches: vi.fn(),
    disposeAllQueries: vi.fn(),
  };
  const entityVersionSubscriptions = {
    onDatabaseChanges: vi.fn(),
    resumePendingFetch: vi.fn(),
    shutdown: vi.fn(() => stopped.entitySubscriptions.promise),
  };
  const eagleSyncQueueMonitor = { start: vi.fn(() => stopped.syncQueueStats.promise) };
  const readDatabasePool = {} as Knex;
  const serviceShutdownController = new AbortController();
  const lifecycle = new EaglesLifecycle(
    databaseChangeMonitor as unknown as DatabaseChangeMonitor,
    sharedQueryRegistry as unknown as SharedQueryRegistry,
    entityVersionSubscriptions as unknown as EntityVersionSubscriptions,
    eagleSyncQueueMonitor as unknown as EagleSyncQueueMonitor,
    readDatabasePool,
    serviceShutdownController,
  );

  return {
    lifecycle,
    stopped,
    databaseChangeMonitor,
    sharedQueryRegistry,
    entityVersionSubscriptions,
    eagleSyncQueueMonitor,
    serviceShutdownController,
  };
};

describe('EaglesLifecycle', () => {
  beforeEach(() => Logger.overrideLogger(false));

  it('starts every background component on bootstrap', () => {
    const { lifecycle, databaseChangeMonitor, eagleSyncQueueMonitor } = createLifecycle();

    lifecycle.onApplicationBootstrap();

    expect(databaseChangeMonitor.start).toHaveBeenCalledTimes(1);
    expect(eagleSyncQueueMonitor.start).toHaveBeenCalledTimes(1);
    expect(registerEaglesMetrics).toHaveBeenCalledTimes(1);
  });

  it('passes database changes to the shared queries and to the entity subscriptions', () => {
    const { lifecycle, databaseChangeMonitor, sharedQueryRegistry, entityVersionSubscriptions } =
      createLifecycle();
    const notification = createNotification([createChange()]);
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onDatabaseChanges(notification);

    expect(sharedQueryRegistry.notifyAffectedQueries).toHaveBeenCalledExactlyOnceWith(notification);
    expect(entityVersionSubscriptions.onDatabaseChanges).toHaveBeenCalledExactlyOnceWith(notification);
  });

  it('resumes the waiting fetches of the shared queries and of the entity subscriptions', () => {
    const { lifecycle, databaseChangeMonitor, sharedQueryRegistry, entityVersionSubscriptions } =
      createLifecycle();
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onResumeFetches();

    expect(sharedQueryRegistry.resumePendingQueryFetches).toHaveBeenCalledTimes(1);
    expect(entityVersionSubscriptions.resumePendingFetch).toHaveBeenCalledTimes(1);
  });

  it('signals shutdown to the whole service as soon as the modules are being destroyed', () => {
    const { lifecycle, serviceShutdownController } = createLifecycle();

    lifecycle.onModuleDestroy();

    expect(serviceShutdownController.signal.aborted).toBe(true);
  });

  it('on shutdown, disposes the shared queries and waits for every component to stop', async () => {
    const { lifecycle, stopped, sharedQueryRegistry } = createLifecycle();
    let isShutdownComplete = false;
    lifecycle.onApplicationBootstrap();
    lifecycle.onModuleDestroy();

    void lifecycle.onApplicationShutdown().then(() => (isShutdownComplete = true));
    expect(sharedQueryRegistry.disposeAllQueries).toHaveBeenCalledTimes(1);

    for (const component of Object.values(stopped)) {
      await flushPromises();
      expect(isShutdownComplete).toBe(false);
      component.resolve();
    }

    await flushPromises();
    expect(isShutdownComplete).toBe(true);
  });
});
