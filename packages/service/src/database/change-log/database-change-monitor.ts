import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { formatErrorSummary } from '../../common/error-log.utils';
import { databaseChangePollCount, databaseChangePollDuration } from '../../common/metrics/metrics';
import { withDatabaseConnection } from '../database-connection.utils';
import { DATABASE_READ_FAILURE_REASON } from '../database-read.errors.constants';
import { DatabaseReadError, getDatabaseReadFailureReason } from '../database-read.errors';
import type { WalPosition } from '../wal/wal-position.types';
import type { ChangeBatch } from './change-event.types';
import { CHANGE_LOG_READ_RESULT } from './change-log.constants';
import {
  CHANGE_MONITOR_STATUS,
  CHANGE_POLL_STATUS,
  POLL_ERROR_LOG_INTERVAL_MS,
  POLL_RETRY_DELAY_MS,
} from './database-change-monitor.constants';
import type {
  MissedChangesListener,
  ChangePollStatus,
  DatabaseChangeListener,
  DatabaseChangeMonitorConfig,
  DatabaseChangeMonitorHealth,
  DatabaseChangeMonitorStatus,
  LoggedPollError,
} from './database-change-monitor.types';
import { readChangeLog } from './read-change-log';
import type { ChangeLogReadPosition } from './read-change-log.types';

const logger = new Logger('DatabaseChangeMonitor');

/**
 * Reads stored database changes from the primary, one poll after another on the dedicated monitor pool, and sends each
 * batch with the WAL position any read reflecting it must include. The read position advances only after a poll's
 * changes were sent to every listener. A failed poll makes change polling unavailable and is retried from the last read
 * position. When unread change-log rows may have been deleted, every active result is invalidated at a new baseline
 * and polling continues from it. Monitoring stops for good only when the database WAL history changed.
 */
export class DatabaseChangeMonitor {
  private readonly changeListeners = new Set<DatabaseChangeListener>();
  private readonly missedChangesListeners = new Set<MissedChangesListener>();
  private readonly resumeFetchListeners = new Set<() => void>();
  private readonly changePollingAbortController = new AbortController();
  private changePolling?: Promise<void>;

  /** Undefined before the first successful poll, which establishes the baseline. */
  private readPosition?: ChangeLogReadPosition;
  /** WAL requirement for the established baseline and changes sent to listeners. */
  private lastNotifiedWalPosition?: WalPosition;
  private walHistoryId?: string;
  private walHistoryChanged = false;
  private changePollingAvailable = false;
  /** Diagnostics only. */
  private lastSuccessfulPollAt?: number;
  /** Throttles repeated identical errors while polls retry during an outage. */
  private lastLoggedPollError?: LoggedPollError;

  constructor(
    private readonly changeMonitorDatabasePool: Knex,
    private readonly config: DatabaseChangeMonitorConfig,
  ) {}

  /** Starts the polling loop once; an instance is not restarted after `stop()`. */
  start(): void {
    if (this.changePolling || this.changePollingAbortController.signal.aborted) return;

    this.changePolling = this.pollChangesUntilStopped(this.changePollingAbortController.signal);
    // An unexpected end stops monitoring for good, which makes readiness fail. Logged as soon as it happens;
    // `stop()` still receives the rejection.
    this.changePolling.catch((error) => {
      this.changePollingAbortController.abort();
      this.setChangePollingAvailable(false);
      logger.error(`Database change polling stopped: ${formatErrorSummary(error)}`);
    });
  }

  /**
   * Cancels the delay or the active database work, then waits until the polling loop has settled. Rejects with a
   * failure that is not the cancellation itself, such as a connection release failure.
   */
  async stop(): Promise<void> {
    this.changePollingAbortController.abort();
    this.setChangePollingAvailable(false);
    await this.changePolling;
  }

  /**
   * A throwing listener fails the poll without advancing the read position, so the next poll reads the same range
   * again, possibly with later changes added. Listeners that already handled the batch can receive its changes again.
   */
  onDatabaseChanges(listener: DatabaseChangeListener): () => void {
    this.changeListeners.add(listener);

    return () => this.changeListeners.delete(listener);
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
    return this.changePollingAvailable;
  }

  isCurrentWalHistory(walHistoryId: string): boolean {
    return !this.walHistoryChanged && this.walHistoryId === walHistoryId;
  }

  hasWalHistoryChanged(): boolean {
    return this.walHistoryChanged;
  }

  /**
   * A baseline is established and monitoring has not stopped. Results stay usable during an ordinary polling outage;
   * after a recovery they may still be fetching again.
   */
  isReady(): boolean {
    return (
      !this.shouldStopPolling(this.changePollingAbortController.signal) && this.readPosition !== undefined
    );
  }

  /** The baseline and notified changes establish the WAL requirement for new reads. */
  getLastNotifiedWalPosition(): WalPosition | undefined {
    return this.lastNotifiedWalPosition;
  }

  getHealth(): DatabaseChangeMonitorHealth {
    const status = this.getStatus();

    return {
      status,
      healthy: status === CHANGE_MONITOR_STATUS.HEALTHY,
      lastSuccessfulPollAt: this.lastSuccessfulPollAt,
    };
  }

  private getStatus(): DatabaseChangeMonitorStatus {
    if (this.walHistoryChanged) return CHANGE_MONITOR_STATUS.WAL_HISTORY_CHANGED;
    if (this.changePollingAbortController.signal.aborted) return CHANGE_MONITOR_STATUS.STOPPED;
    if (!this.readPosition) return CHANGE_MONITOR_STATUS.STARTING;

    return this.changePollingAvailable ? CHANGE_MONITOR_STATUS.HEALTHY : CHANGE_MONITOR_STATUS.UNAVAILABLE;
  }

  /** Polls until stopped or until a restart is required, waiting a fixed delay after each poll. */
  private async pollChangesUntilStopped(signal: AbortSignal): Promise<void> {
    while (!this.shouldStopPolling(signal)) {
      const stopPollTimer = databaseChangePollDuration.startTimer();
      let pollDelayMs = this.config.pollIntervalMs;

      try {
        databaseChangePollCount.inc({ status: await this.pollChanges(signal) });
      } catch (error) {
        // Stopping interrupted the poll: before or after the database work, or by ending its connection.
        if (
          error === signal.reason ||
          getDatabaseReadFailureReason(error) === DATABASE_READ_FAILURE_REASON.READ_CANCELLED
        ) {
          return;
        }
        // Any other failure after `stop()`, such as a connection release failure, rejects the loop for `stop()`.
        if (signal.aborted) throw error;

        this.setChangePollingAvailable(false);
        this.logPollError(error);
        databaseChangePollCount.inc({ status: CHANGE_POLL_STATUS.FAILED });
        pollDelayMs = POLL_RETRY_DELAY_MS;
      } finally {
        stopPollTimer();
      }

      if (this.shouldStopPolling(signal)) return;

      await delay(pollDelayMs, undefined, { signal }).catch((error) => {
        // The timer rejects with an AbortError caused by the signal's reason when `stop()` cancels the wait.
        if (!(error instanceof Error && error.name === 'AbortError' && error.cause === signal.reason))
          throw error;
      });
    }
  }

  /** One complete poll: the database read, then, with the connection released, the processing of its result. */
  private async pollChanges(signal: AbortSignal): Promise<ChangePollStatus> {
    signal.throwIfAborted();
    const changeLogRead = await withDatabaseConnection(this.changeMonitorDatabasePool, signal, (connection) =>
      this.changeMonitorDatabasePool.transaction(
        (transaction) => readChangeLog(transaction, this.readPosition),
        { isolationLevel: 'repeatable read', readOnly: true, connection },
      ),
    );
    signal.throwIfAborted();

    // WAL positions are comparable only within one database history. A different history stops monitoring for good:
    // readiness and liveness fail, and the service must be restarted.
    const databaseWalHistoryId = changeLogRead.requiredWalPosition.walHistoryId;

    if (this.walHistoryId !== undefined && databaseWalHistoryId !== this.walHistoryId) {
      this.walHistoryChanged = true;
      throw new DatabaseReadError(
        DATABASE_READ_FAILURE_REASON.DATABASE_SOURCE_CHANGED,
        'Database WAL history changed; service restart required',
      );
    }

    this.walHistoryId ??= databaseWalHistoryId;

    const hasMissedChanges = changeLogRead.kind === CHANGE_LOG_READ_RESULT.MISSED_CHANGES;

    if (hasMissedChanges) {
      // Which changes were missed is unknown, so every active result is invalidated at the new baseline. The read
      // position below advances only after every listener registered its invalidation; a throwing listener fails the
      // poll, which the loop logs.
      for (const listener of this.missedChangesListeners) listener(changeLogRead.requiredWalPosition);

      this.lastNotifiedWalPosition = changeLogRead.requiredWalPosition;
    } else {
      if (changeLogRead.changes.length > 0) {
        const batch: ChangeBatch = {
          changes: changeLogRead.changes,
          requiredWalPosition: changeLogRead.requiredWalPosition,
        };

        for (const listener of this.changeListeners) listener(batch);
      }
      // An empty poll adds no requirement: unrelated WAL progress must not make every running read too old.
      if (changeLogRead.changes.length > 0 || !this.lastNotifiedWalPosition) {
        this.lastNotifiedWalPosition = changeLogRead.requiredWalPosition;
      }
    }

    this.readPosition = changeLogRead.nextReadPosition;
    this.lastSuccessfulPollAt = Date.now();
    this.setChangePollingAvailable(true);
    // Only after the resume listeners: one that keeps throwing is then logged once per interval, not once per poll.
    this.lastLoggedPollError = undefined;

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
  private setChangePollingAvailable(isAvailable: boolean): void {
    if (this.changePollingAvailable === isAvailable) return;

    this.changePollingAvailable = isAvailable;

    if (!isAvailable) return;

    for (const listener of this.resumeFetchListeners) listener();
  }

  private shouldStopPolling(signal: AbortSignal): boolean {
    return signal.aborted || this.walHistoryChanged;
  }

  /** Logs an error, and the same error summary again only after POLL_ERROR_LOG_INTERVAL_MS. */
  private logPollError(error: unknown): void {
    const errorMessage = formatErrorSummary(error);
    const now = Date.now();
    if (
      this.lastLoggedPollError?.message === errorMessage &&
      now - this.lastLoggedPollError.loggedAt < POLL_ERROR_LOG_INTERVAL_MS
    ) {
      return;
    }

    logger.error(`Database change polling failed: ${errorMessage}`);
    this.lastLoggedPollError = { message: errorMessage, loggedAt: now };
  }
}
