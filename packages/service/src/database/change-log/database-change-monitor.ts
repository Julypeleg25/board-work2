import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { withReadOnlyTransaction } from '../database-connection.utils';
import { DATABASE_CHANGE_MONITOR_POOL } from '../database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../common/shutdown.tokens';
import { delayUntilShutdown } from '../../common/shutdown.utils';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../common/fetch-retry.constants';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  databaseChangeCountMetric,
  databaseChangePollCountMetric,
  databaseChangePollDurationMetric,
} from '../../common/metrics/metrics';
import { CHANGE_POLL_STATUS } from '../../common/metrics/metrics.constants';
import { POLL_INTERVAL_MS, POLLING_OUTAGE_DELAY_MS } from './database-change-monitor.constants';
import type { DatabaseChangeMonitorListeners } from './database-change-monitor.types';
import { fetchChangeLog } from './fetch-change-log';
import type { ChangeLogCursor } from './fetch-change-log.types';

const logger = new Logger('DatabaseChangeMonitor');

@Injectable()
export class DatabaseChangeMonitor {
  private listeners!: DatabaseChangeMonitorListeners;

  private cursor?: ChangeLogCursor;
  private isPollingAvailable = false;
  private lastPollSucceededAtMs = 0;

  constructor(
    @Inject(DATABASE_CHANGE_MONITOR_POOL) private readonly changeMonitorDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  start(listeners: DatabaseChangeMonitorListeners): Promise<void> {
    this.listeners = listeners;
    this.lastPollSucceededAtMs = performance.now();

    return this.runPollingLoop();
  }

  getIsChangePollingAvailable(): boolean {
    return this.isPollingAvailable && !this.shutdownSignal.aborted;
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

        this.setIsPollingAvailable(false);

        if (performance.now() - this.lastPollSucceededAtMs >= POLLING_OUTAGE_DELAY_MS) {
          this.cursor = undefined;
          this.listeners.onPollingOutage();
        }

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

      await delayUntilShutdown(pollDelayMs, this.shutdownSignal);
    }
  }

  private async pollChanges(): Promise<void> {
    const { changes, nextCursor } = await withReadOnlyTransaction(
      this.changeMonitorDatabasePool,
      this.shutdownSignal,
      (transaction) => fetchChangeLog(transaction, this.cursor),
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
    this.lastPollSucceededAtMs = performance.now();
    this.setIsPollingAvailable(true);
  }

  private setIsPollingAvailable(isAvailable: boolean): void {
    if (this.isPollingAvailable === isAvailable) return;

    this.isPollingAvailable = isAvailable;

    if (isAvailable) this.listeners.onPollingAvailable();
  }
}
