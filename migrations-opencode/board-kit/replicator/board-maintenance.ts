import type { Knex } from 'knex';

// Keeps the Board database layer of one reality current for as long as the replicator runs:
// the queue drain every 5 seconds and the change-log cleanup every hour.
// Each call handles one batch; a full batch means more is waiting, so the call is repeated at once.
// Both functions write, so the connection must be the one to the primary database of the reality.
const JOBS = [
  { statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows', batchRows: 500, intervalMs: 5_000 },
  { statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows', batchRows: 10_000, intervalMs: 3_600_000 },
];

export function startBoardMaintenance(database: Knex, reportError: (message: string, error: unknown) => void): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let isStopped = false;

  for (const { statement, batchRows, intervalMs } of JOBS) {
    const run = async (): Promise<void> => {
      try {
        let handledRows = batchRows;
        while (handledRows === batchRows && !isStopped) {
          const result = await database.raw(statement, [batchRows]);
          handledRows = Number(result.rows[0].handled_rows);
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
