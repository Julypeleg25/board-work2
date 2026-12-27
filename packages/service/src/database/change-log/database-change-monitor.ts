import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { withDatabaseConnection } from '../database-connection.utils';
import { DATABASE_CHANGE_MONITOR_POOL } from '../database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../common/shutdown.tokens';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../common/fetch-retry.constants';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  databaseChangeCountMetric,
  databaseChangePollCountMetric,
  databaseChangePollDurationMetric,
} from '../../common/metrics/metrics';
import { CHANGE_POLL_STATUS, POLL_INTERVAL_MS } from './database-change-monitor.constants';
import type { DatabaseChangeMonitorListeners } from './database-change-monitor.types';
import { fetchChangeLog } from './fetch-change-log';
import type { ChangeLogCursor } from './fetch-change-log.types';

const logger = new Logger('DatabaseChangeMonitor');

@Injectable()
export class DatabaseChangeMonitor {
  private listeners!: DatabaseChangeMonitorListeners;

  private cursor?: ChangeLogCursor;
  private isPollingAvailable = false;

  constructor(
    @Inject(DATABASE_CHANGE_MONITOR_POOL) private readonly changeMonitorDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  start(listeners: DatabaseChangeMonitorListeners): Promise<void> {
    this.listeners = listeners;

    return this.runPollingLoop();
  }

  getIsChangePollingAvailable(): boolean {
    return this.isPollingAvailable && !this.shutdownSignal.aborted;
  }

  getIsReady(): boolean {
    return this.cursor !== undefined;
  }

  private async runPollingLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted) {
      const finishPollTimer = databaseChangePollDurationMetric.startTimer();
      let pollDelayMs = POLL_INTERVAL_MS;

      try {
        await this.pollChanges();
        databaseChangePollCountMetric.inc({ status: CHANGE_POLL_STATUS.SUCCESS });
      } catch (error) {
        if (this.shutdownSignal.aborted) return;

        this.updatePollingAvailability(false);
        logger.error({
          message: 'Database change polling failed',
          retryDelayMs: FAILED_FETCH_RETRY_DELAY_MS,
          error: getErrorInfo(error),
        });
        databaseChangePollCountMetric.inc({ status: CHANGE_POLL_STATUS.FAILED });
        pollDelayMs = FAILED_FETCH_RETRY_DELAY_MS;
      } finally {
        finishPollTimer();
      }

      await delay(pollDelayMs, undefined, { signal: this.shutdownSignal }).catch(() => undefined);
    }
  }

  private async pollChanges(): Promise<void> {
    const { changes, nextCursor } = await withDatabaseConnection(
      this.changeMonitorDatabasePool,
      this.shutdownSignal,
      (connection) =>
        this.changeMonitorDatabasePool.transaction(
          (transaction) => fetchChangeLog(transaction, this.cursor),
          {
            isolationLevel: 'repeatable read',
            readOnly: true,
            connection,
          },
        ),
    );

    if (changes.length > 0) {
      this.listeners.onDatabaseChanges(changes);

      databaseChangeCountMetric.inc(changes.length);
    }

    if (this.cursor === undefined) {
      logger.log({
        message: 'Database change polling started',
        pollIntervalMs: POLL_INTERVAL_MS,
      });
    }

    this.cursor = nextCursor;
    this.updatePollingAvailability(true);
  }

  private updatePollingAvailability(isAvailable: boolean): void {
    if (this.isPollingAvailable === isAvailable) return;

    this.isPollingAvailable = isAvailable;

    if (isAvailable) this.listeners.onResumeFetches();
  }
}
