import type { BoardJob } from './board-jobs.types';

export const SYNC_QUEUE_DRAIN_JOB: BoardJob = {
  name: 'queue drain',
  statement: 'SELECT board.sync_queued_eagles(:maxRows) AS handled_rows',
  maxRows: 500,
  intervalMs: 1_000,
  isQueueStateReported: true,
};

export const CHANGE_LOG_CLEANUP_JOB: BoardJob = {
  name: 'change-log cleanup',
  statement:
    "SELECT board.delete_expired_change_log_rows(:maxRows, :changeLogRetentionMs * interval '1 millisecond') AS handled_rows",
  maxRows: 10_000,
  intervalMs: 3_600_000,
  isQueueStateReported: false,
};

export const QUEUE_STATE_STATEMENT = `
  SELECT count(*)::int AS queued_rows,
         count(*) FILTER (WHERE failed_attempts > 0)::int AS failed_rows,
         extract(epoch FROM now() - min(created_at) FILTER (WHERE failed_attempts = 0))::float8 AS oldest_waiting_seconds
    FROM board.eagle_sync_queue`;
