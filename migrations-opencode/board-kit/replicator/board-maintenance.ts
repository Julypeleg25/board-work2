import type { Knex } from 'knex';

// Keeps the Board database layer of one reality current for as long as the replicator runs:
// the queue drain every 5 seconds and the change-log cleanup every hour.
// Each call handles one batch; a full batch means more is waiting, so the call is repeated at once.
// Both functions write, so the connection must be the one to the primary database of the reality.
// After every queue drain the state of the queue is read and reported, so the replicator can record it.
const JOBS = [
  { statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows', batchRows: 500, intervalMs: 5_000, isQueueStateReported: true },
  { statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows', batchRows: 10_000, intervalMs: 3_600_000, isQueueStateReported: false },
];

const QUEUE_STATE_STATEMENT = `
  SELECT count(*)::int AS queued_rows,
         count(*) FILTER (WHERE failed_attempts > 0)::int AS failed_rows,
         extract(epoch FROM now() - min(created_at) FILTER (WHERE failed_attempts = 0))::float8 AS oldest_waiting_seconds
    FROM board.eagle_sync_queue`;

// queuedRows: all rows in the queue. failedRows: rows whose sync failed at least once.
// oldestWaitingSeconds: age of the oldest row that has not failed; null when there is none.
export interface BoardQueueState {
  readonly queuedRows: number;
  readonly failedRows: number;
  readonly oldestWaitingSeconds: number | null;
}

export function startBoardMaintenance(
  database: Knex,
  reportError: (message: string, error: unknown) => void,
  reportQueueState: (queueState: BoardQueueState) => void,
): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let isStopped = false;

  for (const { statement, batchRows, intervalMs, isQueueStateReported } of JOBS) {
    const run = async (): Promise<void> => {
      try {
        let handledRows = batchRows;
        while (handledRows === batchRows && !isStopped) {
          const result = await database.raw(statement, [batchRows]);
          handledRows = Number(result.rows[0].handled_rows);
        }
        if (isQueueStateReported && !isStopped) {
          const result = await database.raw(QUEUE_STATE_STATEMENT);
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
}
