/**
 * Refreshes up to `?` pending eagles and returns how many were refreshed. Failed eagles stay queued and eagles another
 * pod is refreshing are skipped, so the count can be lower than the eagles pending.
 */
export const SYNC_EAGLE_ROWS_SQL = 'SELECT board.sync_queued_eagles(?) AS synced_row_count';

export const FETCH_EAGLE_SYNC_QUEUE_STATS_SQL = `
  SELECT count(*)::text AS queued_row_count,
         count(*) FILTER (WHERE failed_attempts > 0)::text AS failed_row_count,
         extract(epoch FROM now() - min(queued_at) FILTER (WHERE failed_attempts = 0))::float8
           AS oldest_fresh_row_age_seconds
    FROM board.eagle_sync_queue`;

export const SET_TRANSACTION_STATEMENT_TIMEOUT_SQL = "SELECT set_config('statement_timeout', ?, true)";
