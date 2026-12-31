import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocketConnections } from '../../src/api/graphql/web-socket-connections';
import { EaglesLifecycle } from '../../src/app/eagles.lifecycle';
import type { SharedQueryRegistry } from '../../src/board/shared-queries/shared-query-registry';
import type { DatabaseChangeMonitor } from '../../src/database/change-log/database-change-monitor';
import type { DatabaseChangeMonitorListeners } from '../../src/database/change-log/database-change-monitor.types';
import type { EntityVersionSubscriptions } from '../../src/eagles/entities/entity-version-subscriptions';
import { flushPromises } from '../helpers/flush-promises';
import { createChange } from '../helpers/test-data';

vi.mock('../../src/app/eagles.metrics', () => ({ registerEaglesMetrics: vi.fn() }));

const createDeferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((resolvePromise) => (resolve = resolvePromise));

  return { promise, resolve };
};

const createLifecycle = () => {
  const stopped = {
    polling: createDeferred(),
    entitySubscriptions: createDeferred(),
  };
  const databaseChangeMonitor = {
    start: vi.fn((_listeners: DatabaseChangeMonitorListeners) => stopped.polling.promise),
  };
  const sharedQueryRegistry = {
    onDatabaseChanges: vi.fn(),
    invalidateAllQueries: vi.fn(),
    resumePendingFetches: vi.fn(),
  };
  const entityVersionSubscriptions = {
    onDatabaseChanges: vi.fn(),
    requestAllEntityVersions: vi.fn(),
    resumePendingFetches: vi.fn(),
    stop: vi.fn(() => stopped.entitySubscriptions.promise),
  };
  const webSocketConnections = { closeAll: vi.fn() };
  const readDatabasePool = {} as Knex;
  const serviceShutdownController = new AbortController();
  const lifecycle = new EaglesLifecycle(
    databaseChangeMonitor as unknown as DatabaseChangeMonitor,
    sharedQueryRegistry as unknown as SharedQueryRegistry,
    entityVersionSubscriptions as unknown as EntityVersionSubscriptions,
    webSocketConnections as unknown as WebSocketConnections,
    readDatabasePool,
    serviceShutdownController,
  );

  return {
    lifecycle,
    stopped,
    databaseChangeMonitor,
    sharedQueryRegistry,
    entityVersionSubscriptions,
    webSocketConnections,
    serviceShutdownController,
  };
};

describe('EaglesLifecycle', () => {
  beforeEach(() => Logger.overrideLogger(false));

  it('passes database changes to the shared queries and to the entity subscriptions', () => {
    const { lifecycle, databaseChangeMonitor, sharedQueryRegistry, entityVersionSubscriptions } =
      createLifecycle();
    const changes = [createChange()];
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onDatabaseChanges(changes);

    expect(sharedQueryRegistry.onDatabaseChanges).toHaveBeenCalledExactlyOnceWith(changes);
    expect(entityVersionSubscriptions.onDatabaseChanges).toHaveBeenCalledExactlyOnceWith(changes);
  });

  it('resumes the waiting fetches of the shared queries and of the entity subscriptions', () => {
    const { lifecycle, databaseChangeMonitor, sharedQueryRegistry, entityVersionSubscriptions } =
      createLifecycle();
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onPollingAvailable();

    expect(sharedQueryRegistry.resumePendingFetches).toHaveBeenCalledTimes(1);
    expect(entityVersionSubscriptions.resumePendingFetches).toHaveBeenCalledTimes(1);
  });

  it('closes the open sockets on a polling outage, so clients reconnect to a ready instance', () => {
    const {
      lifecycle,
      databaseChangeMonitor,
      webSocketConnections,
      sharedQueryRegistry,
      entityVersionSubscriptions,
    } = createLifecycle();
    lifecycle.onApplicationBootstrap();

    databaseChangeMonitor.start.mock.calls[0][0].onPollingOutage();

    expect(webSocketConnections.closeAll).toHaveBeenCalledExactlyOnceWith(
      'Database change polling is not available',
    );
    expect(sharedQueryRegistry.invalidateAllQueries).toHaveBeenCalledTimes(1);
    expect(entityVersionSubscriptions.requestAllEntityVersions).toHaveBeenCalledTimes(1);
  });

  it('signals shutdown to the whole service as soon as the modules are being destroyed', () => {
    const { lifecycle, serviceShutdownController } = createLifecycle();

    lifecycle.onModuleDestroy();

    expect(serviceShutdownController.signal.aborted).toBe(true);
  });

  it('on shutdown, waits for every component to stop', async () => {
    const { lifecycle, stopped } = createLifecycle();
    let isShutdownComplete = false;
    lifecycle.onApplicationBootstrap();
    lifecycle.onModuleDestroy();

    void lifecycle.onApplicationShutdown().then(() => (isShutdownComplete = true));

    for (const component of Object.values(stopped)) {
      await flushPromises();
      expect(isShutdownComplete).toBe(false);
      component.resolve();
    }

    await flushPromises();
    expect(isShutdownComplete).toBe(true);
  });
});
