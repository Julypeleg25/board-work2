import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  databaseChangeCountMetric,
  databaseChangeDetectionDelayMetric,
  databaseChangePollCountMetric,
  databaseChangePollDurationMetric,
} from '../../common/metrics/metrics';
import { DATABASE_READ_ERROR_REASON, DatabaseReadError } from '../database-read.errors';
import type { WalPosition } from '../wal/wal-position.types';
import { formatLsn } from '../wal/wal-position.utils';
import type { DatabaseChangeNotification } from './change-event.types';
import {
  CHANGE_POLL_STATUS,
  POLL_INTERVAL_MS,
  POLL_RETRY_DELAY_MS,
} from './database-change-monitor.constants';
import type { DatabaseChangeMonitorListeners } from './database-change-monitor.types';
import { readChangeLog } from './read-change-log';
import type { ChangeLogReadPosition } from './read-change-log.types';

const logger = new Logger('DatabaseChangeMonitor');

export class DatabaseChangeMonitor {
  private listeners!: DatabaseChangeMonitorListeners;
  private pollingLoopPromise?: Promise<void>;

  private readPosition?: ChangeLogReadPosition;
  private lastNotifiedWalPosition?: WalPosition;
  private walSourceId?: string;
  private walSourceChanged = false;
  private isPollingAvailable = false;

  constructor(
    private readonly database: Knex,
    private readonly shutdownSignal: AbortSignal,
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

  isCurrentWalSource(walSourceId: string): boolean {
    return !this.walSourceChanged && this.walSourceId === walSourceId;
  }

  hasWalSourceChanged(): boolean {
    return this.walSourceChanged;
  }

  isReady(): boolean {
    return !this.walSourceChanged && this.readPosition !== undefined;
  }

  getLastNotifiedWalPosition(): WalPosition | undefined {
    return this.lastNotifiedWalPosition;
  }

  private async runPollingLoop(): Promise<void> {
    while (!this.shutdownSignal.aborted && !this.walSourceChanged) {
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
    const changeLogReadResult = await this.database.transaction(
      (transaction) => readChangeLog(transaction, this.readPosition),
      { isolationLevel: 'repeatable read', readOnly: true },
    );

    const databaseWalSourceId = changeLogReadResult.requiredWalPosition.walSourceId;

    if (this.walSourceId !== undefined && databaseWalSourceId !== this.walSourceId) {
      this.walSourceChanged = true;
      throw new DatabaseReadError(
        DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
        'Database WAL history changed; service restart required',
        { details: { previousWalSourceId: this.walSourceId, currentWalSourceId: databaseWalSourceId } },
      );
    }

    this.walSourceId ??= databaseWalSourceId;

    if (changeLogReadResult.changes.length > 0) {
      const notification: DatabaseChangeNotification = {
        changes: changeLogReadResult.changes,
        requiredWalPosition: changeLogReadResult.requiredWalPosition,
      };

      this.listeners.onDatabaseChanges(notification);

      databaseChangeCountMetric.inc(changeLogReadResult.changes.length);
      databaseChangeDetectionDelayMetric.observe(changeLogReadResult.changeDetectionDelaySeconds);
    }
    if (changeLogReadResult.changes.length > 0 || !this.lastNotifiedWalPosition) {
      this.lastNotifiedWalPosition = changeLogReadResult.requiredWalPosition;
    }

    if (this.readPosition === undefined) {
      logger.log({
        message: 'Database change polling started',
        walSourceId: databaseWalSourceId,
        lsn: formatLsn(changeLogReadResult.requiredWalPosition.lsn),
        pollIntervalMs: POLL_INTERVAL_MS,
      });
    }

    this.readPosition = changeLogReadResult.nextReadPosition;
    this.updatePollingAvailability(true);
  }

  private updatePollingAvailability(isAvailable: boolean): void {
    if (this.isPollingAvailable === isAvailable) return;

    this.isPollingAvailable = isAvailable;

    if (isAvailable) this.listeners.onResumeFetches();
  }
}
