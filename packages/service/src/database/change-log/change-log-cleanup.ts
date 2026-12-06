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

export class ChangeLogCleanup {
  private cleanupLoopPromise?: Promise<void>;
  private lastSuccessfulCleanupAt?: number;
  private lastFailedCleanupAt?: number;

  constructor(
    private readonly writeDatabasePool: Knex,
    private readonly shutdownSignal: AbortSignal,
  ) {}

  start(): void {
    if (this.cleanupLoopPromise || this.shutdownSignal.aborted) return;

    this.cleanupLoopPromise = this.runCleanupLoop();
    this.cleanupLoopPromise.catch((error) =>
      logger.error(
        'Change-log cleanup stopped',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      ),
    );
  }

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
      await delay(cleanupDelayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch((error) => {
        if (!this.shutdownSignal.aborted) throw error;
      });
    }
  }
}
