import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseQueryCallback } from '../../../src/database/database-connection.types';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../../src/common/fetch-retry.constants';
import { EntityVersionFetcher } from '../../../src/eagles/entities/entity-version-fetcher';
import type { EntityVersionFetchDependencies } from '../../../src/eagles/entities/entity-version-fetcher.types';
import { flushPromises } from '../../helpers/flush-promises';
import { createMockTransaction } from '../../helpers/mock-database';
import type { PendingFetch } from '../../helpers/pending-fetch';

interface PendingVersionFetch extends PendingFetch<Record<string, string>> {
  readonly entityIds: readonly string[];
}

interface FetchedEntityVersions {
  versions: Record<string, string>;
  entityIds: string[];
}

const createFetcher = () => {
  const pendingFetches: PendingVersionFetch[] = [];
  const state = { isChangePollingAvailable: true };
  const unwatchedEntityIds = new Set<string>();
  const fetchedVersions: FetchedEntityVersions[] = [];
  const onEntityVersionsFetched = vi.fn(
    (versionByEntityId: ReadonlyMap<string, string>, entityIds: readonly string[]) => {
      fetchedVersions.push({ versions: Object.fromEntries(versionByEntityId), entityIds: [...entityIds] });
    },
  );
  const { raw, transaction } = createMockTransaction();
  raw.mockResolvedValue({ rows: [] });
  const dependencies = {
    databaseQueryFetcher: {
      fetchQueryResult: (queryName: string, queryCallback: DatabaseQueryCallback<unknown>) => {
        expect(queryName).toBe('entity_versions');
        void queryCallback(transaction);

        return new Promise((resolve, reject) =>
          pendingFetches.push({
            entityIds: raw.mock.calls.at(-1)![1][0],
            resolve: (versionByEntityId) => resolve(new Map(Object.entries(versionByEntityId))),
            reject,
          }),
        );
      },
    },
    databaseChangeMonitor: { getIsChangePollingAvailable: () => state.isChangePollingAvailable },
  } as unknown as EntityVersionFetchDependencies;
  const versionFetcher = new EntityVersionFetcher(
    dependencies,
    onEntityVersionsFetched,
    (entityId) => !unwatchedEntityIds.has(entityId),
  );

  return { versionFetcher, pendingFetches, fetchedVersions, state, unwatchedEntityIds };
};

describe('EntityVersionFetcher', () => {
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

    versionFetcher.requestEntityVersions(['101', '102']);
    expect(pendingFetches).toHaveLength(1);
    expect(pendingFetches[0].entityIds).toEqual(['101', '102']);

    pendingFetches[0].resolve({ '101': 'v1' });
    await flushPromises();

    expect(fetchedVersions).toEqual([{ versions: { '101': 'v1' }, entityIds: ['101', '102'] }]);
  });

  it('does nothing for an empty request', () => {
    const { versionFetcher, pendingFetches } = createFetcher();

    versionFetcher.requestEntityVersions([]);

    expect(pendingFetches).toHaveLength(0);
  });

  it('collects requests that arrive during a fetch into one following fetch', async () => {
    const { versionFetcher, pendingFetches } = createFetcher();
    versionFetcher.requestEntityVersions(['101']);

    versionFetcher.requestEntityVersions(['102']);
    versionFetcher.requestEntityVersions(['103', '102']);
    expect(pendingFetches).toHaveLength(1);

    pendingFetches[0].resolve({});
    await flushPromises();

    expect(pendingFetches).toHaveLength(2);
    expect(pendingFetches[1].entityIds).toEqual(['102', '103']);
  });

  it('holds requests while change polling is unavailable and fetches them when resumed', () => {
    const { versionFetcher, pendingFetches, state } = createFetcher();
    state.isChangePollingAvailable = false;

    versionFetcher.requestEntityVersions(['101']);
    expect(pendingFetches).toHaveLength(0);

    state.isChangePollingAvailable = true;
    versionFetcher.resumePendingFetch();
    expect(pendingFetches[0].entityIds).toEqual(['101']);
  });

  it('retries a failed fetch after the retry delay, together with what was requested meanwhile', async () => {
    const { versionFetcher, pendingFetches, fetchedVersions } = createFetcher();
    const warn = vi.spyOn(Logger.prototype, 'warn');
    versionFetcher.requestEntityVersions(['101']);

    pendingFetches[0].reject(new Error('connection lost'));
    await flushPromises();
    versionFetcher.requestEntityVersions(['102']);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(pendingFetches).toHaveLength(1);

    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(pendingFetches).toHaveLength(2);
    expect([...pendingFetches[1].entityIds].sort()).toEqual(['101', '102']);
    expect(fetchedVersions).toEqual([]);
  });

  it('retries a failed fetch only for the entities that are still watched', async () => {
    const { versionFetcher, pendingFetches, unwatchedEntityIds } = createFetcher();
    versionFetcher.requestEntityVersions(['101', '102']);
    unwatchedEntityIds.add('101');

    pendingFetches[0].reject(new Error('connection lost'));
    await flushPromises();
    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(pendingFetches).toHaveLength(2);
    expect(pendingFetches[1].entityIds).toEqual(['102']);
  });

  it('does not retry a failed fetch when none of its entities is still watched', async () => {
    const { versionFetcher, pendingFetches, unwatchedEntityIds } = createFetcher();
    versionFetcher.requestEntityVersions(['101']);
    unwatchedEntityIds.add('101');

    pendingFetches[0].reject(new Error('connection lost'));
    await flushPromises();
    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(pendingFetches).toHaveLength(1);
  });

  it('holds a fetch that failed while change polling is unavailable and fetches it again when resumed', async () => {
    const { versionFetcher, pendingFetches, state } = createFetcher();
    const warn = vi.spyOn(Logger.prototype, 'warn');
    versionFetcher.requestEntityVersions(['101']);

    state.isChangePollingAvailable = false;
    pendingFetches[0].reject(new Error('connection lost'));
    await flushPromises();
    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(warn).not.toHaveBeenCalled();
    expect(pendingFetches).toHaveLength(1);

    state.isChangePollingAvailable = true;
    versionFetcher.resumePendingFetch();

    expect(pendingFetches[1].entityIds).toEqual(['101']);
  });

  it('stops by waiting for the running fetch to end', async () => {
    const { versionFetcher, pendingFetches } = createFetcher();
    const onStopped = vi.fn();
    versionFetcher.requestEntityVersions(['101']);

    void versionFetcher.stop().then(onStopped);
    await flushPromises();
    expect(onStopped).not.toHaveBeenCalled();

    pendingFetches[0].resolve({});
    await flushPromises();
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it('stops a pending retry', async () => {
    const { versionFetcher, pendingFetches } = createFetcher();
    versionFetcher.requestEntityVersions(['101']);
    pendingFetches[0].reject(new Error('connection lost'));
    await flushPromises();

    await versionFetcher.stop();
    vi.advanceTimersByTime(FAILED_FETCH_RETRY_DELAY_MS);

    expect(pendingFetches).toHaveLength(1);
  });
});
