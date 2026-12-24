import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EaglesLifecycle } from '../../src/app/eagles.lifecycle';
import type { SharedQueryRegistry } from '../../src/board/shared-queries/shared-query-registry';
import type { ChangeLogCleanup } from '../../src/database/change-log/change-log-cleanup';
import type { DatabaseChangeMonitor } from '../../src/database/change-log/database-change-monitor';
import type { DatabaseChangeMonitorListeners } from '../../src/database/change-log/database-change-monitor.types';
import type { DatabaseQueryFetcher } from '../../src/database/database-query-fetcher/database-query-fetcher';
import type { EagleRowSync } from '../../src/database/eagle-row-sync/eagle-row-sync';
import type { EntityDataVersionSubscriptions } from '../../src/eagles/entities/entity-data-version-subscriptions';
import { flushPromises } from '../helpers/mock-database';
import { createChange, createNotification } from '../helpers/test-data';

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((resolvePromise) => (resolve = resolvePromise));

  return { promise, resolve };
};

const createLifecycle = () => {
  const stopped = {
    readDatabaseAvailability: createDeferred(),
    polling: createDeferred(),
    rowSync: createDeferred(),
    cleanup: createDeferred(),
    entitySubscriptions: createDeferred(),
  };
  const databaseChangeMonitor = {
    start: vi.fn<(listeners: DatabaseChangeMonitorListeners) => void>(),
    waitForPollingToStop: vi.fn(() => stopped.polling.promise),
  };
  const databaseQueryFetcher = {
    updateIsReadDatabaseAvailable: vi.fn(() => stopped.readDatabaseAvailability.promise),
  };
  const sharedQueryRegistry = {
    notifyAffectedQueries: vi.fn(),
    resumePendingQueryFetches: vi.fn(),
    disposeAllQueries: vi.fn(),
  };
  const entityDataVersionSubscriptions = {
    onDatabaseChanges: vi.fn(),
    resumePendingFetch: vi.fn(),
    shutdown: vi.fn(() => stopped.entitySubscriptions.promise),
  };
  const eagleRowSync = { start: vi.fn(), waitForSyncToStop: vi.fn(() => stopped.rowSync.promise) };
  const changeLogCleanup = { start: vi.fn(), waitForCleanupToStop: vi.fn(() => stopped.cleanup.promise) };
  const serviceShutdownController = new AbortController();
  const lifecycle = new EaglesLifecycle(
    databaseChangeMonitor as unknown as DatabaseChangeMonitor,
    databaseQueryFetcher as unknown as DatabaseQueryFetcher,
    sharedQueryRegistry as unknown as SharedQueryRegistry,
    entityDataVersionSubscriptions as unknown as EntityDataVersionSubscriptions,
    eagleRowSync as unknown as EagleRowSync,
    changeLogCleanup as unknown as ChangeLogCleanup,
    serviceShutdownController,
  );

  return {
    lifecycle,
    stopped,
    databaseChangeMonitor,
    databaseQueryFetcher,
    sharedQueryRegistry,
    entityDataVersionSubscriptions,
    eagleRowSync,
    changeLogCleanup,
    serviceShutdownController,
  };
};

describe('EaglesLifecycle', () => {
  beforeEach(() => Logger.overrideLogger(false));

  it('starts every background component on bootstrap', () => {
    const { lifecycle, databaseChangeMonitor, databaseQueryFetcher, eagleRowSync, changeLogCleanup } =
      createLifecycle();

    lifecycle.onApplicationBootstrap();

    expect(databaseQueryFetcher.updateIsReadDatabaseAvailable).toHaveBeenCalledTimes(1);
    expect(databaseChangeMonitor.start).toHaveBeenCalledTimes(1);
    expect(eagleRowSync.start).toHaveBeenCalledTimes(1);
    expect(changeLogCleanup.start).toHaveBeenCalledTimes(1);
  });

  it('passes database changes to the shared queries and to the entity subscriptions', () => {
    const { lifecycle, databaseChangeMonitor, sharedQueryRegistry, entityDataVersionSubscriptions } =
      createLifecycle();
    const notification = createNotification([createChange()]);
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onDatabaseChanges(notification);

    expect(sharedQueryRegistry.notifyAffectedQueries).toHaveBeenCalledExactlyOnceWith(notification);
    expect(entityDataVersionSubscriptions.onDatabaseChanges).toHaveBeenCalledExactlyOnceWith(notification);
  });

  it('resumes the waiting fetches of the shared queries and of the entity subscriptions', () => {
    const { lifecycle, databaseChangeMonitor, sharedQueryRegistry, entityDataVersionSubscriptions } =
      createLifecycle();
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onResumeFetches();

    expect(sharedQueryRegistry.resumePendingQueryFetches).toHaveBeenCalledTimes(1);
    expect(entityDataVersionSubscriptions.resumePendingFetch).toHaveBeenCalledTimes(1);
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
