import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_WRITE_POOL } from '../../app/database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../app/eagles.tokens';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  CLEANUP_BATCH_SIZE,
  CLEANUP_BATCH_DELAY_MS,
  CLEANUP_INTERVAL_MS,
  CLEANUP_RETRY_DELAY_MS,
} from './change-log-cleanup.constants';
import { deleteExpiredChangeLogRows } from './change-log-cleanup.queries';

const logger = new Logger('ChangeLogCleanup');

@Injectable()
export class ChangeLogCleanup {
  private cleanupLoopPromise?: Promise<void>;

  constructor(
    @Inject(DATABASE_WRITE_POOL) private readonly writeDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  start(): void {
    this.cleanupLoopPromise = this.runCleanupLoop();
  }

  async waitForCleanupToStop(): Promise<void> {
    await this.cleanupLoopPromise;
  }

  private async runCleanupLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      let cleanupDelayMs: number;

      try {
        const deletedRowCount = await deleteExpiredChangeLogRows(this.writeDatabasePool);
        cleanupDelayMs =
          deletedRowCount === CLEANUP_BATCH_SIZE ? CLEANUP_BATCH_DELAY_MS : CLEANUP_INTERVAL_MS;
      } catch (error) {
        if (this.shutdownSignal.aborted) return;

        logger.warn({
          message: 'Change-log cleanup failed',
          retryDelayMs: CLEANUP_RETRY_DELAY_MS,
          error: getErrorInfo(error),
        });
        cleanupDelayMs = CLEANUP_RETRY_DELAY_MS;
      }
      await delay(cleanupDelayMs, undefined, { signal: this.shutdownSignal, ref: false }).catch(
        () => undefined,
      );
    }
  }
}
