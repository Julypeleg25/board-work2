import type { Knex } from 'knex';
import {
  CHANGE_LOG_CLEANUP_BATCH_ROWS,
  CHANGE_LOG_CLEANUP_INTERVAL_MS,
  CHANGE_LOG_CLEANUP_STATEMENT,
  QUEUE_STATE_STATEMENT,
  SYNC_QUEUE_DRAIN_JOB,
} from './board-maintenance-timer.constants';
import type {
  HandledRowsRow,
  MaintenanceJob,
  QueueStateRow,
  ReportError,
  ReportQueueState,
  StopBoardMaintenance,
} from './board-maintenance-timer.types';

export const getChangeLogCleanupJob = (changeLogRetentionHours: number): MaintenanceJob => ({
  statement: CHANGE_LOG_CLEANUP_STATEMENT,
  batchRows: CHANGE_LOG_CLEANUP_BATCH_ROWS,
  parametersAfterBatchRows: [changeLogRetentionHours],
  intervalMs: CHANGE_LOG_CLEANUP_INTERVAL_MS,
  isQueueStateReported: false,
});

export const startBoardMaintenance = (
  database: Knex,
  changeLogRetentionHours: number,
  reportError: ReportError,
  reportQueueState: ReportQueueState,
): StopBoardMaintenance => {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let isStopped = false;

  const jobs = [SYNC_QUEUE_DRAIN_JOB, getChangeLogCleanupJob(changeLogRetentionHours)];

  for (const { statement, batchRows, parametersAfterBatchRows, intervalMs, isQueueStateReported } of jobs) {
    const run = async (): Promise<void> => {
      try {
        let handledRows = batchRows;

        while (handledRows === batchRows && !isStopped) {
          const result = await database.raw<{ rows: HandledRowsRow[] }>(statement, [
            batchRows,
            ...parametersAfterBatchRows,
          ]);

          handledRows = Number(result.rows[0].handled_rows);
        }

        if (isQueueStateReported && !isStopped) {
          const result = await database.raw<{ rows: QueueStateRow[] }>(QUEUE_STATE_STATEMENT);
          const row = result.rows[0];

          reportQueueState({
            queuedRows: row.queued_rows,
            failedRows: row.failed_rows,
            oldestWaitingSeconds: row.oldest_waiting_seconds,
          });
        }
      } catch (error) {
        reportError(`board maintenance failed: ${statement}`, error);
      }

      if (!isStopped) timers.set(statement, setTimeout(run, intervalMs));
    };

    void run();
  }

  return () => {
    isStopped = true;
    for (const timer of timers.values()) clearTimeout(timer);
  };
};
