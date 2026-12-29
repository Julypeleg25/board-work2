import type { Knex } from 'knex';
import { MAINTENANCE_JOBS, QUEUE_STATE_STATEMENT } from './board-maintenance-timer.constants';
import type {
  HandledRowsRow,
  QueueStateRow,
  ReportError,
  ReportQueueState,
  StopBoardMaintenance,
} from './board-maintenance-timer.types';

export const startBoardMaintenance = (
  database: Knex,
  reportError: ReportError,
  reportQueueState: ReportQueueState,
): StopBoardMaintenance => {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let isStopped = false;

  for (const { statement, batchRows, intervalMs, isQueueStateReported } of MAINTENANCE_JOBS) {
    const run = async (): Promise<void> => {
      try {
        let handledRows = batchRows;

        while (handledRows === batchRows && !isStopped) {
          const result = await database.raw<{ rows: HandledRowsRow[] }>(statement, [batchRows]);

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
