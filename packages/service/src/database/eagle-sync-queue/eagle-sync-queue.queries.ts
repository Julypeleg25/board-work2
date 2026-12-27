export const FETCH_SYNC_QUEUE_STATS_SQL = `
  SELECT count(*)::int AS "queuedRowCount",
         count(*) FILTER (WHERE failed_attempts > 0)::int AS "failedRowCount",
         extract(epoch FROM now() - min(created_at) FILTER (WHERE failed_attempts = 0))::float8
           AS "oldestNonFailedRowAgeSeconds"
    FROM board.eagle_sync_queue`;
