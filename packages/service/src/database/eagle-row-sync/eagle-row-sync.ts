import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import {
  MAX_BATCHES_PER_ITERATION,
  MAX_HEALTHY_QUEUED_AGE_SECONDS,
  MAX_SYNC_QUEUE_STATS_AGE_MS,
  SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS,
  SYNC_BATCH_SIZE,
} from './eagle-row-sync.constants';
import {
  FETCH_SYNC_QUEUE_STATS_SQL,
  SET_TRANSACTION_STATEMENT_TIMEOUT_SQL,
  SYNC_EAGLE_ROWS_SQL,
} from './eagle-row-sync.queries';
import type { EagleSyncQueueStatsRow, SyncCountRow } from './eagle-row-sync.queries.types';
import type { EagleRowSyncConfig, EagleRowSyncHealth, EagleSyncQueueStats } from './eagle-row-sync.types';

const logger = new Logger('EagleRowSync');

export class EagleRowSync {
  private syncLoopPromise?: Promise<void>;
  private syncQueueStats?: EagleSyncQueueStats;
  private lastSyncQueueStatsFetchStartedAt?: number;

  constructor(
    private readonly writeDatabasePool: Knex,
    private readonly config: EagleRowSyncConfig,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  start(): void {
    if (this.syncLoopPromise || this.shutdownSignal.aborted) return;

    this.syncLoopPromise = this.runSyncLoop();
    this.syncLoopPromise.catch((error) =>
      logger.error(
        'Eagle row sync stopped',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      ),
    );
  }

  async waitForSyncToStop(): Promise<void> {
    await this.syncLoopPromise;
  }

  getSyncQueueStats(): EagleSyncQueueStats | undefined {
    return this.syncQueueStats;
  }

  getHealth(): EagleRowSyncHealth {
    const syncQueueStats = this.syncQueueStats;

    return {
      isHealthy:
        !!syncQueueStats &&
        !syncQueueStats.failedRowCount &&
        (syncQueueStats.oldestFreshRowAgeSeconds ?? 0) < MAX_HEALTHY_QUEUED_AGE_SECONDS &&
        Date.now() - syncQueueStats.fetchedAt <= MAX_SYNC_QUEUE_STATS_AGE_MS,
      queuedRowCount: syncQueueStats?.queuedRowCount,
      failedRowCount: syncQueueStats?.failedRowCount,
      oldestFreshRowAgeSeconds: syncQueueStats?.oldestFreshRowAgeSeconds,
      fetchedAt: syncQueueStats?.fetchedAt,
    };
  }

  private async runSyncLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      const isSyncBatchLimitReached = await this.syncQueuedRowsInBatches();
      await this.updateSyncQueueStats();

      if (this.shutdownSignal.aborted) return;
      await this.waitForNextSync(isSyncBatchLimitReached ? 0 : this.config.syncIntervalMs);
    }
  }

  private async updateSyncQueueStats(): Promise<void> {
    const now = Date.now();
    const isStatsFetchRequired =
      this.lastSyncQueueStatsFetchStartedAt === undefined ||
      now - this.lastSyncQueueStatsFetchStartedAt >= this.config.syncIntervalMs;
    if (this.shutdownSignal.aborted || !isStatsFetchRequired) return;

    this.lastSyncQueueStatsFetchStartedAt = now;

    try {
      this.syncQueueStats = await this.fetchSyncQueueStats();
    } catch (error) {
      this.logError('Eagle sync queue stats fetch failed', error);
    }
  }

  private async waitForNextSync(delayMs: number): Promise<void> {
    await delay(delayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch((error) => {
      if (
        error instanceof Error &&
        error.name === 'AbortError' &&
        error.cause === this.shutdownSignal.reason
      )
        return;

      throw error;
    });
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
        } = await this.writeDatabasePool.transaction(
          async (transaction) => {
            await transaction.raw(SET_TRANSACTION_STATEMENT_TIMEOUT_SQL, [
              `${this.config.statementTimeoutMs}ms`,
            ]);

            return transaction.raw<{ rows: SyncCountRow[] }>(SYNC_EAGLE_ROWS_SQL, [SYNC_BATCH_SIZE]);
          },
          { isolationLevel: 'read committed' },
        );

        if (syncedRowCount < SYNC_BATCH_SIZE) return false;
      }

      return !this.shutdownSignal.aborted;
    } catch (error) {
      this.logError('Eagle row sync failed', error);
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
      fetchedAt: Date.now(),
    };
  }

  private logError(message: string, error: unknown): void {
    logger.warn(`${message}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
}
