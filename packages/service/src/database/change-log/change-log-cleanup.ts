import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { formatErrorSummary } from '../../common/error-log.utils';
import {
  CHANGE_LOG_CLEANUP_BATCH_SIZE,
  CLEANUP_BATCH_DELAY_MS,
  CLEANUP_INTERVAL_MS,
  CLEANUP_RETRY_DELAY_MS,
} from './change-log-cleanup.constants';
import { deleteExpiredChangeLogRows } from './change-log-cleanup.queries';
import type { ChangeLogCleanupHealth } from './change-log-cleanup.types';

const logger = new Logger('ChangeLogCleanup');

/**
 * Deletes expired change-log rows in batches, one after another, on the write pool shared with board data sync.
 * Shutdown is owned by that pool's signal: aborting it ends the pool's connections and the wait between batches.
 */
export class ChangeLogCleanup {
  private cleanupPromise?: Promise<void>;
  /**
   * Diagnostics for `/health/dependencies`: a cleanup that keeps failing loses nothing but lets the change log grow,
   * and these times are its only signal.
   */
  private lastSuccessfulCleanupAt?: number;
  private lastFailedCleanupAt?: number;

  constructor(
    private readonly writeDatabasePool: Knex,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  /** Starts the cleanup loop once; it is not restarted after shutdown. */
  start(): void {
    if (this.cleanupPromise || this.shutdownSignal.aborted) return;

    this.cleanupPromise = this.cleanupLoop();
    // Logged as soon as it happens; `waitForShutdown()` still receives the rejection.
    this.cleanupPromise.catch((error) =>
      logger.error(`Change-log cleanup stopped: ${formatErrorSummary(error)}`),
    );
  }

  /** Waits for the loop to settle after the shutdown signal was aborted. */
  async waitForShutdown(): Promise<void> {
    await this.cleanupPromise;
  }

  getHealth(): ChangeLogCleanupHealth {
    return {
      lastSuccessfulCleanupAt: this.lastSuccessfulCleanupAt,
      lastFailedCleanupAt: this.lastFailedCleanupAt,
    };
  }

  private async cleanupLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      let cleanupDelayMs: number;

      try {
        const deletedRowCount = await deleteExpiredChangeLogRows(this.writeDatabasePool);
        this.lastSuccessfulCleanupAt = Date.now();
        cleanupDelayMs =
          deletedRowCount === CHANGE_LOG_CLEANUP_BATCH_SIZE ? CLEANUP_BATCH_DELAY_MS : CLEANUP_INTERVAL_MS;
      } catch (error) {
        // Shutdown ends the pool's connections, which fails the active batch; the error is still logged because
        // the pool gives no reliable way to tell that interruption from a genuine failure.
        if (this.shutdownSignal.aborted) {
          logger.warn(`Change-log cleanup ended by shutdown: ${formatErrorSummary(error)}`);
          return;
        }

        this.lastFailedCleanupAt = Date.now();
        logger.warn(`Change-log cleanup failed: ${formatErrorSummary(error)}`);
        cleanupDelayMs = CLEANUP_RETRY_DELAY_MS;
      }
      // `ref: false`: the wait alone does not keep the process alive.
      await delay(cleanupDelayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch((error) => {
        if (!this.shutdownSignal.aborted) throw error;
      });
    }
  }
}
