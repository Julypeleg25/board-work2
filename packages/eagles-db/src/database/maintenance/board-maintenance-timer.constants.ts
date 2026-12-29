import type { MaintenanceJob } from './board-maintenance-timer.types';

export const MAINTENANCE_JOBS: readonly MaintenanceJob[] = [
  {
    statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows',
    batchRows: 500,
    intervalMs: 1_000,
    isQueueStateReported: true,
  },
  {
    statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows',
    batchRows: 10_000,
    intervalMs: 3_600_000,
    isQueueStateReported: false,
  },
];

export const QUEUE_STATE_STATEMENT = `
  SELECT count(*)::int AS queued_rows,
         count(*) FILTER (WHERE failed_attempts > 0)::int AS failed_rows,
         extract(epoch FROM now() - min(created_at) FILTER (WHERE failed_attempts = 0))::float8 AS oldest_waiting_seconds
    FROM board.eagle_sync_queue`;
