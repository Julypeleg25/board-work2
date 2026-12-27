import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EagleSyncQueueMonitor } from '../../../src/database/eagle-sync-queue/eagle-sync-queue-monitor';
import { SYNC_QUEUE_STATS_INTERVAL_MS } from '../../../src/database/eagle-sync-queue/eagle-sync-queue-monitor.constants';
import type { EagleSyncQueueStats } from '../../../src/database/eagle-sync-queue/eagle-sync-queue.types';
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

const runMonitor = async (queueStats: (EagleSyncQueueStats | Error)[]) => {
  const shutdownController = new AbortController();
  const delaysMs: number[] = [];
  const raw = vi.fn(async () => {
    const stats = queueStats[raw.mock.calls.length - 1];
    if (stats instanceof Error) throw stats;

    return { rows: [stats] };
  });
  mocks.delay = async (delayMs) => {
    delaysMs.push(delayMs);
    if (delaysMs.length >= queueStats.length) shutdownController.abort();
  };
  const eagleSyncQueueMonitor = new EagleSyncQueueMonitor(
    { raw } as unknown as Knex,
    shutdownController.signal,
  );

  await eagleSyncQueueMonitor.start();

  return { eagleSyncQueueMonitor, delaysMs };
};

describe('EagleSyncQueueMonitor', () => {
  beforeEach(() => Logger.overrideLogger(false));

  afterEach(() => vi.restoreAllMocks());

  it('has no queue stats before the first read', () => {
    const eagleSyncQueueMonitor = new EagleSyncQueueMonitor({} as Knex, new AbortController().signal);

    expect(eagleSyncQueueMonitor.getSyncQueueStats()).toBeUndefined();
  });

  it('reads the queue stats at every interval and keeps the latest', async () => {
    const latestStats = { queuedRowCount: 900, failedRowCount: 0, oldestNonFailedRowAgeSeconds: 12 };

    const { eagleSyncQueueMonitor, delaysMs } = await runMonitor([EMPTY_QUEUE, latestStats]);

    expect(delaysMs).toEqual([SYNC_QUEUE_STATS_INTERVAL_MS, SYNC_QUEUE_STATS_INTERVAL_MS]);
    expect(eagleSyncQueueMonitor.getSyncQueueStats()).toEqual(latestStats);
  });

  it('warns once when rows start failing to sync, not at every read', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const failingQueue = { queuedRowCount: 2, failedRowCount: 2, oldestNonFailedRowAgeSeconds: null };

    await runMonitor([EMPTY_QUEUE, failingQueue, failingQueue]);

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Eagle sync queue has rows that failed to sync',
        failedRowCount: 2,
      }),
    );
  });

  it('warns once when the stats cannot be read, not at every failed read', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const readError = new Error('connection lost');

    await runMonitor([readError, readError, EMPTY_QUEUE]);

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Eagle sync queue stats fetch failed',
        error: expect.objectContaining({ message: 'connection lost' }),
      }),
    );
  });

  it('clears the stats when they cannot be read, so the metrics do not show stale numbers', async () => {
    const { eagleSyncQueueMonitor } = await runMonitor([EMPTY_QUEUE, new Error('connection lost')]);

    expect(eagleSyncQueueMonitor.getSyncQueueStats()).toBeUndefined();
  });
});
