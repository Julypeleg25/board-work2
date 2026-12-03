import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { formatErrorSummary } from '../../common/error-log.utils';
import {
  MAX_BATCHES_PER_ITERATION,
  MAX_HEALTHY_QUEUED_AGE_SECONDS,
  MAX_EAGLE_SYNC_QUEUE_STATS_AGE_MS,
  EAGLE_SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS,
  SYNC_BATCH_SIZE,
} from './eagle-row-sync.constants';
import {
  FETCH_EAGLE_SYNC_QUEUE_STATS_SQL,
  SET_TRANSACTION_STATEMENT_TIMEOUT_SQL,
  SYNC_EAGLE_ROWS_SQL,
} from './eagle-row-sync.queries';
import type { EagleSyncQueueStatsRow, SyncedRowCountRow } from './eagle-row-sync.queries.types';
import type { EagleRowSyncConfig, EagleRowSyncHealth, EagleSyncQueueStats } from './eagle-row-sync.types';

const logger = new Logger('EagleRowSync');

/**
 * Keeps `board.eagle_row` in line with its source data: triggers queue every changed eagle, one pending row per
 * eagle, and the sync loop refreshes pending eagles in batches. PostgreSQL coordinates concurrent pods (an eagle
 * another pod is refreshing is skipped) and retries failed eagles.
 */
export class EagleRowSync {
  private syncPromise?: Promise<void>;
  private eagleSyncQueueStats?: EagleSyncQueueStats;
  /** Start of the last stats fetch, successful or not: fetches are at least one stats interval apart. */
  private eagleSyncQueueStatsFetchedAt?: number;

  constructor(
    private readonly writeDatabasePool: Knex,
    private readonly config: EagleRowSyncConfig,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  start(): void {
    if (this.syncPromise || this.shutdownSignal.aborted) return;

    this.syncPromise = this.runSyncLoop();
    this.syncPromise.catch((error) => logger.error(`Eagle row sync stopped: ${formatErrorSummary(error)}`));
  }

  /** Waits for the loop to settle after the shared shutdown signal was aborted. */
  async waitForShutdown(): Promise<void> {
    await this.syncPromise;
  }

  getEagleSyncQueueStats(): EagleSyncQueueStats | undefined {
    return this.eagleSyncQueueStats;
  }

  // Used only for diagnostic health reporting.
  getHealth(): EagleRowSyncHealth {
    const eagleSyncQueueStats = this.eagleSyncQueueStats;

    return {
      healthy:
        !!eagleSyncQueueStats &&
        !eagleSyncQueueStats.failedRowCount &&
        (eagleSyncQueueStats.oldestFreshRowAgeSeconds ?? 0) < MAX_HEALTHY_QUEUED_AGE_SECONDS &&
        Date.now() - eagleSyncQueueStats.fetchedAt <= MAX_EAGLE_SYNC_QUEUE_STATS_AGE_MS,
      queuedRowCount: eagleSyncQueueStats?.queuedRowCount,
      failedRowCount: eagleSyncQueueStats?.failedRowCount,
      oldestFreshRowAgeSeconds: eagleSyncQueueStats?.oldestFreshRowAgeSeconds,
      fetchedAt: eagleSyncQueueStats?.fetchedAt,
    };
  }

  /** Syncs queued rows until shutdown, waiting one sync interval whenever the queue is empty. */
  private async runSyncLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      const hasMoreQueuedRows = await this.syncBatches();
      await this.refreshEagleSyncQueueStats();

      if (this.shutdownSignal.aborted) return;
      // A zero delay still yields to the event loop.
      await this.delayNextSync(hasMoreQueuedRows ? 0 : this.config.syncIntervalMs);
    }
  }

  /** Fetches queue stats at most once per stats interval; a failed fetch keeps the previous stats. */
  private async refreshEagleSyncQueueStats(): Promise<void> {
    const now = Date.now();
    const isDue =
      this.eagleSyncQueueStatsFetchedAt === undefined ||
      now - this.eagleSyncQueueStatsFetchedAt >= this.config.queueStatsIntervalMs;
    if (this.shutdownSignal.aborted || !isDue) return;

    this.eagleSyncQueueStatsFetchedAt = now;

    try {
      this.eagleSyncQueueStats = await this.fetchEagleSyncQueueStats();
    } catch (error) {
      this.logError('Eagle sync queue stats fetch failed', error);
    }
  }

  /** Resolves after delayMs, or early and without error on shutdown. */
  private async delayNextSync(delayMs: number): Promise<void> {
    await delay(delayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch((error) => {
      if (!(
        error instanceof Error &&
        error.name === 'AbortError' &&
        error.cause === this.shutdownSignal.reason
      )) {
        throw error;
      }
    });
  }

  /**
   * Syncs up to MAX_BATCHES_PER_ITERATION batches and returns whether more eagles are left: true only when every
   * batch was full. A batch comes back short when eagles failed or another pod holds them, so neither keeps the loop
   * going without a delay.
   * A failed sync is logged and returns false, so the loop waits a sync interval before retrying.
   */
  private async syncBatches(): Promise<boolean> {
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
            // Also set on the pool's connections as a startup parameter, which an intermediary such as PgBouncer may
            // not pass on; kept until the deployed connection path is verified.
            await transaction.raw(SET_TRANSACTION_STATEMENT_TIMEOUT_SQL, [
              `${this.config.statementTimeoutMs}ms`,
            ]);

            return transaction.raw<{ rows: SyncedRowCountRow[] }>(SYNC_EAGLE_ROWS_SQL, [SYNC_BATCH_SIZE]);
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

  private async fetchEagleSyncQueueStats(): Promise<EagleSyncQueueStats> {
    const {
      rows: [eagleSyncQueueStatsRow],
    } = await this.writeDatabasePool.transaction(async (transaction) => {
      await transaction.raw(SET_TRANSACTION_STATEMENT_TIMEOUT_SQL, [
        `${EAGLE_SYNC_QUEUE_STATS_STATEMENT_TIMEOUT_MS}ms`,
      ]);

      return transaction.raw<{ rows: EagleSyncQueueStatsRow[] }>(FETCH_EAGLE_SYNC_QUEUE_STATS_SQL);
    });

    return {
      queuedRowCount: Number(eagleSyncQueueStatsRow.queued_row_count),
      failedRowCount: Number(eagleSyncQueueStatsRow.failed_row_count),
      oldestFreshRowAgeSeconds: eagleSyncQueueStatsRow.oldest_fresh_row_age_seconds ?? undefined,
      fetchedAt: Date.now(),
    };
  }

  /**
   * The shared shutdown signal ends the write pool's connections, which fails the active transaction. The pool gives
   * no reliable way to tell that interruption from a genuine failure, so errors during shutdown are logged too.
   */
  private logError(message: string, error: unknown): void {
    const shutdownNote = this.shutdownSignal.aborted ? ' during shutdown' : '';
    logger.warn(`${message}${shutdownNote}: ${formatErrorSummary(error)}`);
  }
}
