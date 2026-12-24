import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseQueryCallback } from '../../../src/database/database-query-fetcher/database-query-fetcher.types';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../../src/database/database-query-fetcher/database-query-fetcher.constants';
import { EntityDataVersionFetcher } from '../../../src/eagles/entities/entity-data-version-fetcher';
import type { EntityDataVersionFetchDependencies } from '../../../src/eagles/entities/entity-data-version-fetcher.types';
import { flushPromises } from '../../helpers/mock-database';

interface PendingFetch {
  readonly entityIds: readonly string[];
  resolve(versionByEntityId: Record<string, string>): void;
  reject(error: Error): void;
}

const createFetcher = () => {
  const pendingFetches: PendingFetch[] = [];
  const shutdownController = new AbortController();
  const state = { isChangePollingAvailable: true };
  const fetchedVersions: { versions: Record<string, string>; entityIds: string[] }[] = [];
  const onEntityDataVersionsFetched = vi.fn(
    (versionByEntityId: ReadonlyMap<string, string>, entityIds: ReadonlySet<string>) => {
      fetchedVersions.push({ versions: Object.fromEntries(versionByEntityId), entityIds: [...entityIds] });
    },
  );
  const fetchEagleVersions = vi.fn();
  const dependencies = {
    databaseQueryFetcher: {
      fetchQueryResult: (queryName: string, queryCallback: DatabaseQueryCallback<unknown>) => {
        expect(queryName).toBe('entity_versions');
        void queryCallback({} as never);

        return new Promise((resolve, reject) =>
          pendingFetches.push({
            entityIds: fetchEagleVersions.mock.calls.at(-1)![0],
            resolve: (versionByEntityId) => resolve(new Map(Object.entries(versionByEntityId))),
            reject,
          }),
        );
      },
    },
    eagleEntityRepository: { fetchEagleVersions },
    databaseChangeMonitor: { isChangePollingAvailable: () => state.isChangePollingAvailable },
    shutdownSignal: shutdownController.signal,
  } as unknown as EntityDataVersionFetchDependencies;
  const versionFetcher = new EntityDataVersionFetcher(dependencies, onEntityDataVersionsFetched);

  return { versionFetcher, pendingFetches, fetchedVersions, state, shutdownController };
};

describe('EntityDataVersionFetcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Logger.overrideLogger(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fetches the requested entities and reports their versions', async () => {
    const { versionFetcher, pendingFetches, fetchedVersions } = createFetcher();

    versionFetcher.requestEntityDataVersions(['101', '102']);
    expect(pendingFetches).toHaveLength(1);
    expect(pendingFetches[0].entityIds).toEqual(['101', '102']);

    pendingFetches[0].resolve({ '101': 'v1' });
    await flushPromises();

    expect(fetchedVersions).toEqual([{ versions: { '101': 'v1' }, entityIds: ['101', '102'] }]);
  });

  it('does nothing for an empty request', () => {
    const { versionFetcher, pendingFetches } = createFetcher();

    versionFetcher.requestEntityDataVersions([]);

    expect(pendingFetches).toHaveLength(0);
  });

  it('collects requests that arrive during a fetch into one following fetch', async () => {
    const { versionFetcher, pendingFetches } = createFetcher();
    versionFetcher.requestEntityDataVersions(['101']);

    versionFetcher.requestEntityDataVersions(['102']);
    versionFetcher.requestEntityDataVersions(['103', '102']);
    expect(pendingFetches).toHaveLength(1);

    pendingFetches[0].resolve({});
    await flushPromises();

    expect(pendingFetches).toHaveLength(2);
    expect(pendingFetches[1].entityIds).toEqual(['102', '103']);
  });

  it('holds requests while change polling is unavailable and fetches them when resumed', () => {
    const { versionFetcher, pendingFetches, state } = createFetcher();
    state.isChangePollingAvailable = false;

    versionFetcher.requestEntityDataVersions(['101']);
    expect(pendingFetches).toHaveLength(0);

    state.isChangePollingAvailable = true;
    versionFetcher.resumePendingFetch();
    expect(pendingFetches[0].entityIds).toEqual(['101']);
  });

  it('retries a failed fetch after the retry delay, together with what was requested meanwhile', async () => {
    const { versionFetcher, pendingFetches, fetchedVersions } = createFetcher();
    const warn = vi.spyOn(Logger.prototype, 'warn');
    versionFetcher.requestEntityDataVersions(['101']);

    pendingFetches[0].reject(new Error('connection lost'));
    await flushPromises();
    versionFetcher.requestEntityDataVersions(['102']);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(pendingFetches).toHaveLength(1);

    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(pendingFetches).toHaveLength(2);
    expect([...pendingFetches[1].entityIds].sort()).toEqual(['101', '102']);
    expect(fetchedVersions).toEqual([]);
  });

  it('drops an entity nobody watches any more, both before and during a fetch', async () => {
    const { versionFetcher, pendingFetches, fetchedVersions } = createFetcher();
    versionFetcher.requestEntityDataVersions(['101', '102']);
    versionFetcher.requestEntityDataVersions(['103', '104']);

    versionFetcher.removePendingEntity('102');
    versionFetcher.removePendingEntity('104');
    pendingFetches[0].resolve({ '101': 'v1', '102': 'v1' });
    await flushPromises();

    expect(fetchedVersions[0].entityIds).toEqual(['101']);
    expect(pendingFetches[1].entityIds).toEqual(['103']);
  });

  it('does not retry a fetch that failed because the service is shutting down', async () => {
    const { versionFetcher, pendingFetches, shutdownController } = createFetcher();
    const warn = vi.spyOn(Logger.prototype, 'warn');
    versionFetcher.requestEntityDataVersions(['101']);

    shutdownController.abort();
    pendingFetches[0].reject(new Error('cancelled'));
    await flushPromises();
    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(warn).not.toHaveBeenCalled();
    expect(pendingFetches).toHaveLength(1);
  });
});
