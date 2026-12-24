import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EagleRowSync } from '../../../src/database/eagle-row-sync/eagle-row-sync';
import {
  MAX_BATCHES_PER_ITERATION,
  SYNC_BATCH_SIZE,
  SYNC_INTERVAL_MS,
} from '../../../src/database/eagle-row-sync/eagle-row-sync.constants';
import { SYNC_EAGLE_ROWS_SQL } from '../../../src/database/eagle-row-sync/eagle-row-sync.queries';
import type { EagleSyncQueueStats } from '../../../src/database/eagle-row-sync/eagle-row-sync.types';
import type { MockDelay } from '../../helpers/mock-delay';

const mocks = vi.hoisted(() => ({ delay: undefined as unknown as MockDelay }));

vi.mock('node:timers/promises', () => ({
  setTimeout: (...delayArguments: Parameters<MockDelay>) => mocks.delay(...delayArguments),
}));

const EMPTY_QUEUE: EagleSyncQueueStats = {
  queuedRowCount: 0,
  failedRowCount: 0,
  oldestNonFailedRowAgeSeconds: null,
};

interface SyncScript {
  readonly syncedRowCounts: (number | Error)[];
  readonly queueStats?: (EagleSyncQueueStats | Error)[];
  readonly iterationCount?: number;
}

const runSync = async ({ syncedRowCounts, queueStats = [EMPTY_QUEUE], iterationCount = 1 }: SyncScript) => {
  const shutdownController = new AbortController();
  const delaysMs: number[] = [];
  let syncIndex = 0;
  let statsIndex = 0;
  const raw = vi.fn(async (statement: string) => {
    if (statement === SYNC_EAGLE_ROWS_SQL) {
      const syncedRowCount = syncedRowCounts[Math.min(syncIndex++, syncedRowCounts.length - 1)];
      if (syncedRowCount instanceof Error) throw syncedRowCount;

      return { rows: [{ synced_row_count: syncedRowCount }] };
    }

    const stats = queueStats[Math.min(statsIndex++, queueStats.length - 1)];
    if (stats instanceof Error) throw stats;

    return { rows: [stats] };
  });
  mocks.delay = async (delayMs) => {
    delaysMs.push(delayMs);
    if (delaysMs.length >= iterationCount) shutdownController.abort();
  };
  const eagleRowSync = new EagleRowSync({ raw } as unknown as Knex, shutdownController.signal);

  eagleRowSync.start();
  await eagleRowSync.waitForSyncToStop();

  const syncCalls = raw.mock.calls.filter(([statement]) => statement === SYNC_EAGLE_ROWS_SQL);

  return { eagleRowSync, delaysMs, syncCalls, shutdownController };
};

describe('EagleRowSync', () => {
  beforeEach(() => Logger.overrideLogger(false));

  afterEach(() => vi.restoreAllMocks());

  it('has no queue stats before the first sync', () => {
    const eagleRowSync = new EagleRowSync({} as Knex, new AbortController().signal);

    expect(eagleRowSync.getSyncQueueStats()).toBeUndefined();
  });

  it('syncs one batch and waits for the next interval when the queue is drained', async () => {
    const { syncCalls, delaysMs } = await runSync({ syncedRowCounts: [3] });

    expect(syncCalls).toEqual([[SYNC_EAGLE_ROWS_SQL, [SYNC_BATCH_SIZE]]]);
    expect(delaysMs).toEqual([SYNC_INTERVAL_MS]);
  });

  it('keeps syncing full batches until a batch comes back short', async () => {
    const { syncCalls, delaysMs } = await runSync({ syncedRowCounts: [SYNC_BATCH_SIZE, SYNC_BATCH_SIZE, 7] });

    expect(syncCalls).toHaveLength(3);
    expect(delaysMs).toEqual([SYNC_INTERVAL_MS]);
  });

  it('pauses after the batch limit to refresh the stats, then continues at once while the queue is still full', async () => {
    const { syncCalls, delaysMs, eagleRowSync } = await runSync({
      syncedRowCounts: [SYNC_BATCH_SIZE],
      queueStats: [{ queuedRowCount: 900, failedRowCount: 0, oldestNonFailedRowAgeSeconds: 12 }],
    });

    expect(syncCalls).toHaveLength(MAX_BATCHES_PER_ITERATION);
    expect(delaysMs).toEqual([0]);
    expect(eagleRowSync.getSyncQueueStats()).toEqual({
      queuedRowCount: 900,
      failedRowCount: 0,
      oldestNonFailedRowAgeSeconds: 12,
    });
  });

  it('logs a failed sync, still refreshes the stats and tries again after the interval', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { delaysMs, eagleRowSync } = await runSync({ syncedRowCounts: [new Error('deadlock detected')] });

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Eagle row sync failed' }),
    );
    expect(delaysMs).toEqual([SYNC_INTERVAL_MS]);
    expect(eagleRowSync.getSyncQueueStats()).toEqual(EMPTY_QUEUE);
  });

  it('warns once when rows start failing to sync, not on every iteration', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const failingQueue = { queuedRowCount: 2, failedRowCount: 2, oldestNonFailedRowAgeSeconds: null };

    await runSync({
      syncedRowCounts: [0],
      queueStats: [EMPTY_QUEUE, failingQueue, failingQueue],
      iterationCount: 3,
    });

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Eagle row sync has rows that failed to sync', failedRowCount: 2 }),
    );
  });

  it('clears the stats when they cannot be read, so the metrics do not show stale numbers', async () => {
    const { eagleRowSync } = await runSync({
      syncedRowCounts: [0],
      queueStats: [EMPTY_QUEUE, new Error('connection lost')],
      iterationCount: 2,
    });

    expect(eagleRowSync.getSyncQueueStats()).toBeUndefined();
  });

  it('stops between batches when the service shuts down, without logging the interruption', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const shutdownController = new AbortController();
    const raw = vi.fn(async (statement: string) => {
      if (statement !== SYNC_EAGLE_ROWS_SQL) throw new Error('Connection terminated');
      shutdownController.abort();

      return { rows: [{ synced_row_count: SYNC_BATCH_SIZE }] };
    });
    mocks.delay = async (_delayMs, _value, options) => options?.signal?.throwIfAborted();
    const eagleRowSync = new EagleRowSync({ raw } as unknown as Knex, shutdownController.signal);

    eagleRowSync.start();
    await eagleRowSync.waitForSyncToStop();

    expect(raw.mock.calls.filter(([statement]) => statement === SYNC_EAGLE_ROWS_SQL)).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
