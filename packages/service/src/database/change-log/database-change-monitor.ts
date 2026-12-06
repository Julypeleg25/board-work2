import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import {
  databaseChangePollCountMetric,
  databaseChangePollDurationMetric,
} from '../../common/metrics/metrics';
import { withDatabaseConnection } from '../database-connection.utils';
import {
  DATABASE_READ_ERROR_REASON,
  DatabaseReadError,
  getDatabaseReadErrorReason,
} from '../database-read.errors';
import type { WalPosition } from '../wal/wal-position.types';
import type { DatabaseChangeNotification } from './change-event.types';
import { CHANGE_LOG_READ_RESULT } from './change-log.constants';
import {
  CHANGE_MONITOR_STATUS,
  CHANGE_POLL_STATUS,
  POLL_RETRY_DELAY_MS,
} from './database-change-monitor.constants';
import type {
  MissedChangesListener,
  ChangePollStatus,
  DatabaseChangeListener,
  DatabaseChangeMonitorConfig,
  DatabaseChangeMonitorHealth,
  DatabaseChangeMonitorStatus,
} from './database-change-monitor.types';
import { readChangeLog } from './read-change-log';
import type { ChangeLogReadPosition } from './read-change-log.types';

const logger = new Logger('DatabaseChangeMonitor');

export class DatabaseChangeMonitor {
  private readonly databaseChangeListeners = new Set<DatabaseChangeListener>();
  private readonly missedChangesListeners = new Set<MissedChangesListener>();
  private readonly resumeFetchListeners = new Set<() => void>();
  private readonly pollingAbortController = new AbortController();
  private pollingLoopPromise?: Promise<void>;

  private readPosition?: ChangeLogReadPosition;
  private lastNotifiedWalPosition?: WalPosition;
  private walSourceId?: string;
  private walSourceChanged = false;
  private isPollingAvailable = false;
  private lastSuccessfulPollAt?: number;

  constructor(
    private readonly database: Knex,
    private readonly config: DatabaseChangeMonitorConfig,
  ) {}

  start(): void {
    if (this.pollingLoopPromise || this.pollingAbortController.signal.aborted) return;

    this.pollingLoopPromise = this.runPollingLoop(this.pollingAbortController.signal);
    this.pollingLoopPromise.catch((error) => {
      this.pollingAbortController.abort();
      this.updatePollingAvailability(false);
      logger.error(
        'Database change polling stopped',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    });
  }

  async stop(): Promise<void> {
    this.pollingAbortController.abort();
    this.updatePollingAvailability(false);
    await this.pollingLoopPromise;
  }

  onDatabaseChanges(listener: DatabaseChangeListener): () => void {
    this.databaseChangeListeners.add(listener);

    return () => this.databaseChangeListeners.delete(listener);
  }

  onMissedChanges(listener: MissedChangesListener): () => void {
    this.missedChangesListeners.add(listener);

    return () => this.missedChangesListeners.delete(listener);
  }

  onResumeFetches(listener: () => void): () => void {
    this.resumeFetchListeners.add(listener);

    return () => this.resumeFetchListeners.delete(listener);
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
    return this.isPollingEnabled(this.pollingAbortController.signal) && this.readPosition !== undefined;
  }

  getLastNotifiedWalPosition(): WalPosition | undefined {
    return this.lastNotifiedWalPosition;
  }

  getHealth(): DatabaseChangeMonitorHealth {
    const status = this.getStatus();

    return {
      status,
      isHealthy: status === CHANGE_MONITOR_STATUS.HEALTHY,
      lastSuccessfulPollAt: this.lastSuccessfulPollAt,
    };
  }

  private getStatus(): DatabaseChangeMonitorStatus {
    if (this.walSourceChanged) return CHANGE_MONITOR_STATUS.WAL_HISTORY_CHANGED;
    if (this.pollingAbortController.signal.aborted) return CHANGE_MONITOR_STATUS.STOPPED;
    if (!this.readPosition) return CHANGE_MONITOR_STATUS.STARTING;

    return this.isPollingAvailable ? CHANGE_MONITOR_STATUS.HEALTHY : CHANGE_MONITOR_STATUS.UNAVAILABLE;
  }

  private async runPollingLoop(cancellationSignal: AbortSignal): Promise<void> {
    while (this.isPollingEnabled(cancellationSignal)) {
      const finishPollTimer = databaseChangePollDurationMetric.startTimer();
      let pollDelayMs = this.config.pollIntervalMs;

      try {
        databaseChangePollCountMetric.inc({ status: await this.pollChanges(cancellationSignal) });
      } catch (error) {
        if (
          error === cancellationSignal.reason ||
          getDatabaseReadErrorReason(error) === DATABASE_READ_ERROR_REASON.READ_CANCELLED
        ) {
          return;
        }
        if (cancellationSignal.aborted) throw error;

        this.updatePollingAvailability(false);
        logger.error(
          'Database change polling failed',
          error instanceof Error ? (error.stack ?? error.message) : String(error),
        );
        databaseChangePollCountMetric.inc({ status: CHANGE_POLL_STATUS.FAILED });
        pollDelayMs = POLL_RETRY_DELAY_MS;
      } finally {
        finishPollTimer();
      }

      if (!this.isPollingEnabled(cancellationSignal)) return;

      await delay(pollDelayMs, undefined, { signal: cancellationSignal }).catch((error) => {
        if (!(error instanceof Error && error.name === 'AbortError' && error.cause === cancellationSignal.reason)) {
          throw error;
        }
      });
    }
  }

  private async pollChanges(cancellationSignal: AbortSignal): Promise<ChangePollStatus> {
    cancellationSignal.throwIfAborted();
    const changeLogReadResult = await withDatabaseConnection(this.database, cancellationSignal, (connection) =>
      this.database.transaction(
        (transaction) => readChangeLog(transaction, this.readPosition),
        { isolationLevel: 'repeatable read', readOnly: true, connection },
      ),
    );
    cancellationSignal.throwIfAborted();

    const databaseWalSourceId = changeLogReadResult.requiredWalPosition.walSourceId;

    if (this.walSourceId !== undefined && databaseWalSourceId !== this.walSourceId) {
      this.walSourceChanged = true;
      throw new DatabaseReadError(
        DATABASE_READ_ERROR_REASON.DATABASE_SOURCE_CHANGED,
        'Database WAL history changed; service restart required',
      );
    }

    this.walSourceId ??= databaseWalSourceId;

    const hasMissedChanges = changeLogReadResult.kind === CHANGE_LOG_READ_RESULT.MISSED_CHANGES;

    if (hasMissedChanges) {
      for (const listener of this.missedChangesListeners) listener(changeLogReadResult.requiredWalPosition);

      this.lastNotifiedWalPosition = changeLogReadResult.requiredWalPosition;
    } else {
      if (changeLogReadResult.changes.length > 0) {
        const notification: DatabaseChangeNotification = {
          changes: changeLogReadResult.changes,
          requiredWalPosition: changeLogReadResult.requiredWalPosition,
        };

        for (const listener of this.databaseChangeListeners) listener(notification);
      }
      if (changeLogReadResult.changes.length > 0 || !this.lastNotifiedWalPosition) {
        this.lastNotifiedWalPosition = changeLogReadResult.requiredWalPosition;
      }
    }

    this.readPosition = changeLogReadResult.nextReadPosition;
    this.lastSuccessfulPollAt = Date.now();
    this.updatePollingAvailability(true);

    if (!hasMissedChanges) return CHANGE_POLL_STATUS.SUCCESS;

    logger.warn(
      'Unread change-log rows may have been deleted by cleanup. All active queries and watched entities were ' +
        'invalidated and a new monitoring baseline was established; fresh results are being fetched, and polling ' +
        'continues.',
    );

    return CHANGE_POLL_STATUS.RECOVERED;
  }

  private updatePollingAvailability(isAvailable: boolean): void {
    if (this.isPollingAvailable === isAvailable) return;

    this.isPollingAvailable = isAvailable;

    if (!isAvailable) return;

    for (const listener of this.resumeFetchListeners) listener();
  }

  private isPollingEnabled(cancellationSignal: AbortSignal): boolean {
    return !cancellationSignal.aborted && !this.walSourceChanged;
  }
}
