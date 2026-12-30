import type { MaintenanceJob } from './board-maintenance-timer.types';

export const SYNC_QUEUE_DRAIN_JOB: MaintenanceJob = {
  statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows',
  batchRows: 500,
  parametersAfterBatchRows: [],
  intervalMs: 1_000,
  isQueueStateReported: true,
};

export const CHANGE_LOG_CLEANUP_STATEMENT =
  'SELECT board.delete_expired_change_log_rows(?, make_interval(hours => ?)) AS handled_rows';
export const CHANGE_LOG_CLEANUP_BATCH_ROWS = 10_000;
export const CHANGE_LOG_CLEANUP_INTERVAL_MS = 3_600_000;

export const QUEUE_STATE_STATEMENT = `
  SELECT count(*)::int AS queued_rows,
         count(*) FILTER (WHERE failed_attempts > 0)::int AS failed_rows,
         extract(epoch FROM now() - min(created_at) FILTER (WHERE failed_attempts = 0))::float8 AS oldest_waiting_seconds
    FROM board.eagle_sync_queue`;
