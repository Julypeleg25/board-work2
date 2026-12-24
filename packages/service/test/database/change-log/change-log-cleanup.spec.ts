import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangeLogCleanup } from '../../../src/database/change-log/change-log-cleanup';
import {
  CLEANUP_BATCH_DELAY_MS,
  CLEANUP_BATCH_SIZE,
  CLEANUP_INTERVAL_MS,
  CLEANUP_RETRY_DELAY_MS,
  CLEANUP_STATEMENT_TIMEOUT_MS,
} from '../../../src/database/change-log/change-log-cleanup.constants';
import { deleteExpiredChangeLogRows } from '../../../src/database/change-log/change-log-cleanup.queries';
import { createMockTransaction } from '../../helpers/mock-database';
import type { MockDelay } from '../../helpers/mock-delay';

const mocks = vi.hoisted(() => ({ delay: undefined as unknown as MockDelay }));

vi.mock('node:timers/promises', () => ({
  setTimeout: (...delayArguments: Parameters<MockDelay>) => mocks.delay(...delayArguments),
}));

const createPool = (deleteOutcomes: (number | Error)[]) => {
  const { raw, transaction } = createMockTransaction();
  let cleanupIndex = 0;

  raw.mockImplementation(async (statement: string) => {
    if (!statement.includes('delete_expired_change_log_rows')) return { rows: [] };

    const deleteOutcome = deleteOutcomes[cleanupIndex++];
    if (deleteOutcome instanceof Error) throw deleteOutcome;

    return { rows: [{ deleted_row_count: deleteOutcome }] };
  });

  const pool = {
    transaction: vi.fn((callback: (transaction: Knex.Transaction) => unknown) => callback(transaction)),
  };

  return {
    pool: pool as unknown as Knex,
    transactionOptions: pool.transaction,
    raw,
    getCleanupCount: () => cleanupIndex,
  };
};

describe('deleteExpiredChangeLogRows', () => {
  it('deletes one batch under a statement timeout that applies to this transaction only', async () => {
    const { pool, transactionOptions, raw } = createPool([42]);

    await expect(deleteExpiredChangeLogRows(pool)).resolves.toBe(42);

    expect(raw.mock.calls[0]).toEqual([
      "SELECT set_config('statement_timeout', ?, true)",
      [`${CLEANUP_STATEMENT_TIMEOUT_MS}ms`],
    ]);
    expect(raw.mock.calls[1][1]).toEqual([CLEANUP_BATCH_SIZE]);
    expect(transactionOptions).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'read committed',
    });
  });
});

describe('ChangeLogCleanup', () => {
  const runCleanups = async (deleteOutcomes: (number | Error)[]) => {
    const shutdownController = new AbortController();
    const { pool, getCleanupCount } = createPool(deleteOutcomes);
    const delaysMs: number[] = [];
    mocks.delay = async (delayMs, _value, options) => {
      delaysMs.push(delayMs);
      expect(options?.signal).toBe(shutdownController.signal);
      if (getCleanupCount() >= deleteOutcomes.length) shutdownController.abort();
    };
    const cleanup = new ChangeLogCleanup(pool, shutdownController.signal);

    cleanup.start();
    await cleanup.waitForCleanupToStop();

    return { delaysMs, getCleanupCount };
  };

  beforeEach(() => Logger.overrideLogger(false));

  afterEach(() => vi.restoreAllMocks());

  it('continues after a short pause while full batches keep coming, then waits for the next interval', async () => {
    const { delaysMs } = await runCleanups([CLEANUP_BATCH_SIZE, CLEANUP_BATCH_SIZE, 12]);

    expect(delaysMs).toEqual([CLEANUP_BATCH_DELAY_MS, CLEANUP_BATCH_DELAY_MS, CLEANUP_INTERVAL_MS]);
  });

  it('waits for the next interval when nothing was deleted', async () => {
    const { delaysMs } = await runCleanups([0]);

    expect(delaysMs).toEqual([CLEANUP_INTERVAL_MS]);
  });

  it('logs a failed cleanup and tries again after the retry delay', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { delaysMs, getCleanupCount } = await runCleanups([new Error('lock timeout'), 0]);

    expect(delaysMs).toEqual([CLEANUP_RETRY_DELAY_MS, CLEANUP_INTERVAL_MS]);
    expect(getCleanupCount()).toBe(2);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Change-log cleanup failed', retryDelayMs: CLEANUP_RETRY_DELAY_MS }),
    );
  });

  it('stops quietly when a cleanup fails because the service is shutting down', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const shutdownController = new AbortController();
    const pool = {
      transaction: vi.fn(async () => {
        shutdownController.abort();
        throw new Error('Connection terminated');
      }),
    };
    mocks.delay = vi.fn();
    const cleanup = new ChangeLogCleanup(pool as unknown as Knex, shutdownController.signal);

    cleanup.start();
    await cleanup.waitForCleanupToStop();

    expect(warn).not.toHaveBeenCalled();
    expect(mocks.delay).not.toHaveBeenCalled();
  });
});
