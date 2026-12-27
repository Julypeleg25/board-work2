import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_READ_POOL } from '../database.tokens';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../common/shutdown.tokens';
import { SYNC_QUEUE_STATS_INTERVAL_MS } from './eagle-sync-queue-monitor.constants';
import { FETCH_SYNC_QUEUE_STATS_SQL } from './eagle-sync-queue.queries';
import type { EagleSyncQueueStats } from './eagle-sync-queue.types';
import type { SingleQueryRow } from '../sql.types';

const logger = new Logger('EagleSyncQueueMonitor');

@Injectable()
export class EagleSyncQueueMonitor {
  private syncQueueStats?: EagleSyncQueueStats;
  private isStatsFetchFailing = false;

  constructor(
    @Inject(DATABASE_READ_POOL) private readonly readDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  start(): Promise<void> {
    return this.runStatsLoop();
  }

  getSyncQueueStats(): EagleSyncQueueStats | undefined {
    return this.syncQueueStats;
  }

  private async runStatsLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      await this.updateSyncQueueStats();

      await delay(SYNC_QUEUE_STATS_INTERVAL_MS, undefined, { signal: this.shutdownSignal }).catch(
        () => undefined,
      );
    }
  }

  private async updateSyncQueueStats(): Promise<void> {
    try {
      const {
        rows: [syncQueueStats],
      } = await this.readDatabasePool.raw<SingleQueryRow<EagleSyncQueueStats>>(FETCH_SYNC_QUEUE_STATS_SQL);

      if (!this.syncQueueStats?.failedRowCount && syncQueueStats.failedRowCount) {
        logger.warn({ message: 'Eagle sync queue has rows that failed to sync', ...syncQueueStats });
      }

      this.syncQueueStats = syncQueueStats;
      this.isStatsFetchFailing = false;
    } catch (error) {
      this.syncQueueStats = undefined;

      if (this.isStatsFetchFailing || this.shutdownSignal.aborted) return;

      this.isStatsFetchFailing = true;
      logger.warn({ message: 'Eagle sync queue stats fetch failed', error: getErrorInfo(error) });
    }
  }
}
