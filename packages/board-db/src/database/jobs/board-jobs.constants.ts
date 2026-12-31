export const SYNC_QUEUE_DRAIN_INTERVAL_MS = 1_000;

export const SYNC_QUEUE_DRAIN_MAX_ROWS = 500;

export const CHANGE_LOG_CLEANUP_INTERVAL_MS = 3_600_000;

export const CHANGE_LOG_CLEANUP_MAX_ROWS = 10_000;

export const REBUILD_INTERVAL_MS = 10_000;

export const REBUILD_MAX_ROWS = 500;

export const SYNC_QUEUE_STATE_STATEMENT = `
  SELECT count(*)::int AS "queuedRows",
         count(*) FILTER (WHERE failed_attempts > 0)::int AS "failedRows",
         extract(epoch FROM now() - min(created_at) FILTER (WHERE failed_attempts = 0))::float8 AS "oldestWaitingSeconds"
    FROM board.eagle_sync_queue`;
