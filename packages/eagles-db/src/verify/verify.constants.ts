export const VERIFY_INTERVAL_MS = 60_000;
export const EXPECTED_TRIGGER_COUNT = 57;

export const VERIFY_CHECK_NAME = {
  objectsInstalled: 'board objects installed',
  triggersInstalled: 'board triggers installed and always enabled',
  indexesValid: 'no invalid index on the board or source tables',
  verifyRan: 'the verify ran',
} as const;

export const BOARD_CATALOG_SQL = `
  SELECT to_regprocedure('board.sync_eagle_rows(text[])') IS NOT NULL
         AND to_regprocedure('board.sync_queued_eagles(integer)') IS NOT NULL
         AND to_regprocedure('board.delete_expired_change_log_rows(integer, interval)') IS NOT NULL
         AND to_regclass('board.eagle_row') IS NOT NULL
         AND to_regclass('board.change_log') IS NOT NULL
         AND to_regclass('board.eagle_sync_queue') IS NOT NULL AS objects_installed,
         (SELECT count(*)::int FROM pg_trigger
           WHERE NOT tgisinternal
             AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'))) AS trigger_count,
         (SELECT count(*)::int FROM pg_trigger
           WHERE NOT tgisinternal AND tgenabled <> 'A'
             AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'))) AS not_always_enabled_count,
         (SELECT string_agg(indexrelid::regclass::text, ', ') FROM pg_index
           WHERE (NOT indisvalid OR NOT indisready)
             AND indrelid IN (SELECT oid FROM pg_class
                               WHERE relnamespace IN (to_regnamespace('board'), to_regnamespace('herd'),
                                                      to_regnamespace('zoo')))) AS invalid_indexes`;

export const SYNC_QUEUE_STATE_SQL = `
  SELECT count(*)::int AS queued_rows,
         (count(*) FILTER (WHERE failed_attempts > 0))::int AS failing_rows,
         coalesce(extract(epoch FROM clock_timestamp() - min(created_at)), 0)::float8 AS oldest_age_seconds
    FROM board.eagle_sync_queue`;
