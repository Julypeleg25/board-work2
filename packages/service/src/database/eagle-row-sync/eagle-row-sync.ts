import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_WRITE_POOL } from '../../app/database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../app/eagles.tokens';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { MAX_BATCHES_PER_ITERATION, SYNC_BATCH_SIZE, SYNC_INTERVAL_MS } from './eagle-row-sync.constants';
import { FETCH_SYNC_QUEUE_STATS_SQL, SYNC_EAGLE_ROWS_SQL } from './eagle-row-sync.queries';
import type { EagleSyncQueueStats } from './eagle-row-sync.types';

const logger = new Logger('EagleRowSync');

@Injectable()
export class EagleRowSync {
  private syncLoopPromise?: Promise<void>;
  private syncQueueStats?: EagleSyncQueueStats;

  constructor(
    @Inject(DATABASE_WRITE_POOL) private readonly writeDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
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

      await delay(isSyncBatchLimitReached ? 0 : SYNC_INTERVAL_MS, undefined, {
        signal: this.shutdownSignal,
        ref: false,
      }).catch(() => undefined);
    }
  }

  private async updateSyncQueueStats(): Promise<void> {
    try {
      const {
        rows: [syncQueueStats],
      } = await this.writeDatabasePool.raw<{ rows: EagleSyncQueueStats[] }>(FETCH_SYNC_QUEUE_STATS_SQL);

      if (!this.syncQueueStats?.failedRowCount && syncQueueStats.failedRowCount) {
        logger.warn({ message: 'Eagle row sync has rows that failed to sync', ...syncQueueStats });
      }

      this.syncQueueStats = syncQueueStats;
    } catch {
      this.syncQueueStats = undefined;
    }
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
        } = await this.writeDatabasePool.raw<{ rows: { synced_row_count: number }[] }>(SYNC_EAGLE_ROWS_SQL, [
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
}
