import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import {
  CLEANUP_BATCH_SIZE,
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
  private cleanupLoopPromise?: Promise<void>;
  /** Timestamps reported by `/health/dependencies`; a successful run includes deleting zero rows. */
  private lastSuccessfulCleanupAt?: number;
  private lastFailedCleanupAt?: number;

  constructor(
    private readonly writeDatabasePool: Knex,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  /** Starts the cleanup loop once; it is not restarted after shutdown. */
  start(): void {
    if (this.cleanupLoopPromise || this.shutdownSignal.aborted) return;

    this.cleanupLoopPromise = this.runCleanupLoop();
    // Logged as soon as it happens; `waitForCleanupToStop()` still receives the rejection.
    this.cleanupLoopPromise.catch((error) =>
      logger.error(
        'Change-log cleanup stopped',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      ),
    );
  }

  /** Waits for the loop to settle after the shutdown signal was aborted. */
  async waitForCleanupToStop(): Promise<void> {
    await this.cleanupLoopPromise;
  }

  getHealth(): ChangeLogCleanupHealth {
    return {
      lastSuccessfulCleanupAt: this.lastSuccessfulCleanupAt,
      lastFailedCleanupAt: this.lastFailedCleanupAt,
    };
  }

  private async runCleanupLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      let cleanupDelayMs: number;

      try {
        const deletedRowCount = await deleteExpiredChangeLogRows(this.writeDatabasePool);
        this.lastSuccessfulCleanupAt = Date.now();
        cleanupDelayMs =
          deletedRowCount === CLEANUP_BATCH_SIZE ? CLEANUP_BATCH_DELAY_MS : CLEANUP_INTERVAL_MS;
      } catch (error) {
        // Shutdown ends the pool's connections, which fails the active batch; the error is still logged because
        // the pool gives no reliable way to tell that interruption from a genuine failure.
        if (this.shutdownSignal.aborted) {
          logger.warn(
            `Change-log cleanup ended by shutdown: ${
              error instanceof Error ? (error.stack ?? error.message) : String(error)
            }`,
          );
          return;
        }

        this.lastFailedCleanupAt = Date.now();
        logger.warn(
          `Change-log cleanup failed: ${
            error instanceof Error ? (error.stack ?? error.message) : String(error)
          }`,
        );
        cleanupDelayMs = CLEANUP_RETRY_DELAY_MS;
      }
      // `ref: false`: the wait alone does not keep the process alive.
      await delay(cleanupDelayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch((error) => {
        if (!this.shutdownSignal.aborted) throw error;
      });
    }
  }
}
