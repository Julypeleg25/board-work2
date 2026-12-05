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

/**
 * Reads stored changes from the primary and notifies listeners with the WAL position a read reflecting them must
 * include. The read position advances only after every listener receives the notification. Failed polls are retried
 * from the last read position. If cleanup may have deleted unread rows, every active result is invalidated at a new
 * baseline. Polling stops if the WAL source changes.
 */
export class DatabaseChangeMonitor {
  private readonly databaseChangeListeners = new Set<DatabaseChangeListener>();
  private readonly missedChangesListeners = new Set<MissedChangesListener>();
  private readonly resumeFetchListeners = new Set<() => void>();
  private readonly pollingAbortController = new AbortController();
  private pollingLoopPromise?: Promise<void>;

  /** Undefined before the first successful poll, which establishes the baseline. */
  private readPosition?: ChangeLogReadPosition;
  /** WAL requirement for the established baseline and changes sent to listeners. */
  private lastNotifiedWalPosition?: WalPosition;
  private walSourceId?: string;
  private walSourceChanged = false;
  private isPollingAvailable = false;
  /** Diagnostics only. */
  private lastSuccessfulPollAt?: number;

  constructor(
    private readonly database: Knex,
    private readonly config: DatabaseChangeMonitorConfig,
  ) {}

  /** Starts the polling loop once; an instance is not restarted after `stop()`. */
  start(): void {
    if (this.pollingLoopPromise || this.pollingAbortController.signal.aborted) return;

    this.pollingLoopPromise = this.runPollingLoop(this.pollingAbortController.signal);
    // An unexpected end stops monitoring for good, which makes readiness fail. Logged as soon as it happens;
    // `stop()` still receives the rejection.
    this.pollingLoopPromise.catch((error) => {
      this.pollingAbortController.abort();
      this.updatePollingAvailability(false);
      logger.error(
        'Database change polling stopped',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    });
  }

  /**
   * Cancels the delay or the active database work, then waits until the polling loop has settled. Rejects with a
   * failure that is not the cancellation itself, such as a connection release failure.
   */
  async stop(): Promise<void> {
    this.pollingAbortController.abort();
    this.updatePollingAvailability(false);
    await this.pollingLoopPromise;
  }

  /**
   * A throwing listener fails the poll without advancing the read position, so the next poll reads the same range
   * again, possibly with later changes added. Listeners that already handled the notification can receive its changes
   * again.
   */
  onDatabaseChanges(listener: DatabaseChangeListener): () => void {
    this.databaseChangeListeners.add(listener);

    return () => this.databaseChangeListeners.delete(listener);
  }

  /**
   * Called when unread change-log rows may have been deleted, with the new baseline's WAL position. Each listener must
   * register its invalidation before returning. A throwing listener fails the poll without advancing the read position,
   * so the next poll detects the gap again and every listener invalidates again.
   */
  onMissedChanges(listener: MissedChangesListener): () => void {
    this.missedChangesListeners.add(listener);

    return () => this.missedChangesListeners.delete(listener);
  }

  /** Called each time change polling becomes available, so fetches paused while it was unavailable resume. */
  onResumeFetches(listener: () => void): () => void {
    this.resumeFetchListeners.add(listener);

    return () => this.resumeFetchListeners.delete(listener);
  }

  /** Whether paused subscription fetches may run: the last poll succeeded. */
  isChangePollingAvailable(): boolean {
    return this.isPollingAvailable;
  }

  isCurrentWalSource(walSourceId: string): boolean {
    return !this.walSourceChanged && this.walSourceId === walSourceId;
  }

  hasWalSourceChanged(): boolean {
    return this.walSourceChanged;
  }

  /**
   * True once a baseline exists while polling is enabled; ordinary outages and recovery fetches do not block readiness.
   */
  isReady(): boolean {
    return this.isPollingEnabled(this.pollingAbortController.signal) && this.readPosition !== undefined;
  }

  /** The baseline and notified changes establish the WAL requirement for new reads. */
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

  /** Polls until disabled, delaying by the configured interval after success and the retry delay after failure. */
  private async runPollingLoop(cancellationSignal: AbortSignal): Promise<void> {
    while (this.isPollingEnabled(cancellationSignal)) {
      const finishPollTimer = databaseChangePollDurationMetric.startTimer();
      let pollDelayMs = this.config.pollIntervalMs;

      try {
        databaseChangePollCountMetric.inc({ status: await this.pollChanges(cancellationSignal) });
      } catch (error) {
        // Stopping interrupted the poll: before or after the database work, or by ending its connection.
        if (
          error === cancellationSignal.reason ||
          getDatabaseReadErrorReason(error) === DATABASE_READ_ERROR_REASON.READ_CANCELLED
        ) {
          return;
        }
        // Any other failure after `stop()`, such as a connection release failure, rejects the loop for `stop()`.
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
        // The timer rejects with an AbortError caused by the signal's reason when `stop()` cancels the wait.
        if (!(error instanceof Error && error.name === 'AbortError' && error.cause === cancellationSignal.reason)) {
          throw error;
        }
      });
    }
  }

  /** One complete poll: the database read, then, with the connection released, the processing of its result. */
  private async pollChanges(cancellationSignal: AbortSignal): Promise<ChangePollStatus> {
    cancellationSignal.throwIfAborted();
    const changeLogReadResult = await withDatabaseConnection(this.database, cancellationSignal, (connection) =>
      this.database.transaction(
        (transaction) => readChangeLog(transaction, this.readPosition),
        { isolationLevel: 'repeatable read', readOnly: true, connection },
      ),
    );
    cancellationSignal.throwIfAborted();

    // WAL positions are comparable only within one source. A source change stops monitoring and causes health checks
    // to fail.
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
      // Which changes were missed is unknown, so every active result is invalidated at the new baseline. The read
      // position below advances only after every listener registered its invalidation; a throwing listener fails the
      // poll, which the loop logs.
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
      // An empty poll adds no requirement: unrelated WAL progress must not make every running read too old.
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

  /**
   * Assigns change-polling availability before calling the resume listeners, and calls them only when it becomes true.
   * A throwing resume listener fails the poll after its read position advanced: polling becomes unavailable, and the
   * next successful poll calls every resume listener again.
   */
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
