import { setTimeout as delay } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { DATABASE_CHANGE_MONITOR_POOL } from '../../app/database.tokens';
import { SERVICE_SHUTDOWN_SIGNAL } from '../../app/eagles.tokens';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  databaseChangeCountMetric,
  databaseChangeDetectionDelayMetric,
  databaseChangePollCountMetric,
  databaseChangePollDurationMetric,
} from '../../common/metrics/metrics';
import {
  CHANGE_POLL_STATUS,
  POLL_INTERVAL_MS,
  POLL_RETRY_DELAY_MS,
} from './database-change-monitor.constants';
import type { DatabaseChangeMonitorListeners } from './database-change-monitor.types';
import { readChangeLog } from './read-change-log';
import type { ChangeLogReadPosition } from './read-change-log.types';

const logger = new Logger('DatabaseChangeMonitor');

@Injectable()
export class DatabaseChangeMonitor {
  private listeners!: DatabaseChangeMonitorListeners;
  private pollingLoopPromise?: Promise<void>;

  private readPosition?: ChangeLogReadPosition;
  private latestChangeLsn?: string;
  private isPollingAvailable = false;

  constructor(
    @Inject(DATABASE_CHANGE_MONITOR_POOL) private readonly changeMonitorDatabasePool: Knex,
    @Inject(SERVICE_SHUTDOWN_SIGNAL) private readonly shutdownSignal: AbortSignal,
  ) {}

  start(listeners: DatabaseChangeMonitorListeners): void {
    this.listeners = listeners;
    this.pollingLoopPromise = this.runPollingLoop();
  }

  async waitForPollingToStop(): Promise<void> {
    await this.pollingLoopPromise;
  }

  isChangePollingAvailable(): boolean {
    return this.isPollingAvailable;
  }

  isReady(): boolean {
    return this.readPosition !== undefined;
  }

  getLatestChangeLsn(): string | undefined {
    return this.latestChangeLsn;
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
          retryDelayMs: POLL_RETRY_DELAY_MS,
          error: getErrorInfo(error),
        });
        databaseChangePollCountMetric.inc({ status: CHANGE_POLL_STATUS.FAILED });
        pollDelayMs = POLL_RETRY_DELAY_MS;
      } finally {
        finishPollTimer();
      }

      await delay(pollDelayMs, undefined, { signal: this.shutdownSignal }).catch(() => undefined);
    }
  }

  private async pollChanges(): Promise<void> {
    const { changes, changeDetectionDelaySeconds, nextReadPosition, replayedLsn } =
      await this.changeMonitorDatabasePool.transaction(
        (transaction) => readChangeLog(transaction, this.readPosition),
        { isolationLevel: 'repeatable read', readOnly: true },
      );

    if (changes.length > 0) {
      this.latestChangeLsn = replayedLsn;
      this.listeners.onDatabaseChanges({ changes });

      databaseChangeCountMetric.inc(changes.length);
      databaseChangeDetectionDelayMetric.observe(changeDetectionDelaySeconds);
    }

    this.latestChangeLsn ??= replayedLsn;

    if (this.readPosition === undefined) {
      logger.log({ message: 'Database change polling started', lsn: replayedLsn, pollIntervalMs: POLL_INTERVAL_MS });
    }

    this.readPosition = nextReadPosition;
    this.updatePollingAvailability(true);
  }

  private updatePollingAvailability(isAvailable: boolean): void {
    if (this.isPollingAvailable === isAvailable) return;

    this.isPollingAvailable = isAvailable;

    if (isAvailable) this.listeners.onResumeFetches();
  }
}
