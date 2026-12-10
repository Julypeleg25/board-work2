-- Fills board.eagle_row from the source tables in ONE transaction, and fails as a whole if the result is not
-- complete: nothing is left half-built, and running it again is safe. Source writes wait until it ends.
-- Migration board_finish_build then creates the indexes on the filled table and marks the board ready.
SET LOCAL lock_timeout = '5s';

-- Every table the flat row is computed from. SHARE lets reads through and makes writers wait, so no source change can
-- commit while the rows are computed and none needs a per-eagle lock. The lock timeout applies: a busy table fails
-- the build at once instead of queueing behind it.
LOCK TABLE {{i:eagle@schema}}.{{i:eagle}} IN SHARE MODE;
LOCK TABLE {{i:moose@schema}}.{{i:moose}} IN SHARE MODE;
LOCK TABLE {{i:otter@schema}}.{{i:otter}} IN SHARE MODE;
LOCK TABLE {{i:fox@schema}}.{{i:fox}} IN SHARE MODE;
LOCK TABLE {{i:boar@schema}}.{{i:boar}} IN SHARE MODE;
LOCK TABLE {{i:wolf@schema}}.{{i:wolf}} IN SHARE MODE;
LOCK TABLE {{i:hawk@schema}}.{{i:hawk}} IN SHARE MODE;
LOCK TABLE {{i:elephant@schema}}.{{i:elephant}} IN SHARE MODE;
LOCK TABLE {{i:hornet@schema}}.{{i:hornet}} IN SHARE MODE;
LOCK TABLE {{i:eaglePolicy@schema}}.{{i:eaglePolicy}} IN SHARE MODE;
LOCK TABLE {{i:eagleScore@schema}}.{{i:eagleScore}} IN SHARE MODE;
-- A queue worker that is already running waits, so no row is written by two transactions at once; reads continue.
LOCK TABLE board.eagle_row IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  chunk_ids        text[];
  last_id          text;
  eagles_done      bigint := 0;
  changed_rows     bigint := 0;
  missing_rows     bigint;
  leftover_rows    bigint;
  problems         text;
  started_at       CONSTANT timestamptz := clock_timestamp();
  eagles_per_chunk CONSTANT int := 500;
BEGIN
  SELECT string_agg(format('%s.%s %s: %s', source_schema, source_table, source_column, problem), '; ') INTO problems
    FROM board.missing_source_indexes();
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'board initial build not started: source lookups have no index: %', problems;
  END IF;

  LOOP
    EXECUTE 'SELECT array_agg(source_page.{{i:eagle.id}}::text), max(source_page.{{i:eagle.id}})
               FROM (SELECT source_row.{{i:eagle.id}} FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                      WHERE $1::text IS NULL OR source_row.{{i:eagle.id}} > $1
                      ORDER BY source_row.{{i:eagle.id}} LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_chunk;
    EXIT WHEN chunk_ids IS NULL;
    changed_rows := changed_rows + board.write_eagle_rows(chunk_ids, log_changes => false);
    eagles_done := eagles_done + cardinality(chunk_ids);
    IF eagles_done % (eagles_per_chunk * 100) = 0 THEN
      RAISE NOTICE 'board initial build: % eagles done, % elapsed',
                   eagles_done, date_trunc('second', clock_timestamp() - started_at);
    END IF;
  END LOOP;

  DELETE FROM board.eagle_row board_row
   WHERE NOT EXISTS (SELECT 1 FROM {{i:eagle@schema}}.{{i:eagle}} source_row WHERE source_row.{{i:eagle.id}} = board_row.eagle_id);

  -- Every eagle was just written from the committed source data, so queued work is done. Rows a running worker
  -- holds are left to it: syncing them again changes nothing.
  DELETE FROM board.eagle_sync_queue
   WHERE id IN (SELECT id FROM board.eagle_sync_queue FOR UPDATE SKIP LOCKED);

  -- No change-log row was written. A service that is already polling is told through the path it has for unread
  -- rows that are gone: it drops every result and fetches again.
  UPDATE board.change_log_cleanup
     SET highest_deleted_transaction_id = greatest(highest_deleted_transaction_id, pg_current_xact_id()::text::bigint);

  SELECT missing, extra INTO missing_rows, leftover_rows FROM board.missing_and_leftover_rows();
  IF missing_rows <> 0 OR leftover_rows <> 0 THEN
    RAISE EXCEPTION 'board initial build failed: % eagles have no flat row and % flat rows have no eagle',
                    missing_rows, leftover_rows;
  END IF;
  SELECT string_agg(format('%s.%s %s: %s', schema, "table", trigger, problem), '; ') INTO problems
    FROM board.trigger_problems;
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'board initial build failed: source triggers are not as expected: %', problems;
  END IF;

  RAISE NOTICE 'board initial build: % eagles, % flat rows written, % elapsed',
               eagles_done, changed_rows, date_trunc('second', clock_timestamp() - started_at);
END $$;
