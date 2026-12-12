import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  MAX_BATCHES_PER_ITERATION,
  SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS,
  SYNC_BATCH_SIZE,
  SYNC_INTERVAL_MS,
} from './eagle-row-sync.constants';
import {
  FETCH_SYNC_QUEUE_STATS_SQL,
  SET_TRANSACTION_STATEMENT_TIMEOUT_SQL,
  SYNC_EAGLE_ROWS_SQL,
} from './eagle-row-sync.queries';
import type { EagleSyncQueueStatsRow, SyncCountRow } from './eagle-row-sync.queries.types';
import type { EagleSyncQueueStats } from './eagle-row-sync.types';

const logger = new Logger('EagleRowSync');

export class EagleRowSync {
  private syncLoopPromise?: Promise<void>;
  private syncQueueStats?: EagleSyncQueueStats;

  constructor(
    private readonly writeDatabasePool: Knex,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  start(): void {
    this.syncLoopPromise = this.runSyncLoop();
  }

  async waitForSyncToStop(): Promise<void> {
    await this.syncLoopPromise;
  }

  getSyncQueueStats(): EagleSyncQueueStats | undefined {
    return this.syncQueueStats;
  }

  private async runSyncLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      const isSyncBatchLimitReached = await this.syncQueuedRowsInBatches();
      await this.updateSyncQueueStats();

      await this.waitForNextSync(isSyncBatchLimitReached ? 0 : SYNC_INTERVAL_MS);
    }
  }

  private async updateSyncQueueStats(): Promise<void> {
    try {
      const syncQueueStats = await this.fetchSyncQueueStats();

      if (!this.syncQueueStats?.failedRowCount && syncQueueStats.failedRowCount) {
        logger.warn({ message: 'Eagle row sync has rows that failed to sync', ...syncQueueStats });
      }

      this.syncQueueStats = syncQueueStats;
    } catch {
      this.syncQueueStats = undefined;
    }
  }

  private async waitForNextSync(delayMs: number): Promise<void> {
    await delay(delayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch(() => undefined);
  }

  private async syncQueuedRowsInBatches(): Promise<boolean> {
    try {
      for (
        let batchIndex = 0;
        batchIndex < MAX_BATCHES_PER_ITERATION && !this.shutdownSignal.aborted;
        batchIndex++
      ) {
        const {
          rows: [{ synced_row_count: syncedRowCount }],
        } = await this.writeDatabasePool.raw<{ rows: SyncCountRow[] }>(SYNC_EAGLE_ROWS_SQL, [
          SYNC_BATCH_SIZE,
        ]);

        if (syncedRowCount < SYNC_BATCH_SIZE) return false;
      }

      return true;
    } catch (error) {
      if (!this.shutdownSignal.aborted) {
        logger.warn({
          message: 'Eagle row sync failed',
          retryDelayMs: SYNC_INTERVAL_MS,
          error: getErrorInfo(error),
        });
      }

      return false;
    }
  }

  private async fetchSyncQueueStats(): Promise<EagleSyncQueueStats> {
    const {
      rows: [syncQueueStatsRow],
    } = await this.writeDatabasePool.transaction(async (transaction) => {
      await transaction.raw(SET_TRANSACTION_STATEMENT_TIMEOUT_SQL, [
        `${SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS}ms`,
      ]);

      return transaction.raw<{ rows: EagleSyncQueueStatsRow[] }>(FETCH_SYNC_QUEUE_STATS_SQL);
    });

    return {
      queuedRowCount: Number(syncQueueStatsRow.queued_row_count),
      failedRowCount: Number(syncQueueStatsRow.failed_row_count),
      oldestFreshRowAgeSeconds: syncQueueStatsRow.oldest_fresh_row_age_seconds ?? undefined,
    };
  }
}
