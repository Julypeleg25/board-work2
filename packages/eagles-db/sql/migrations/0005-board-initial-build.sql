-- Synthetic Herd database: migrations/0005-board-initial-build.sql
-- Fills board.eagle_row from the source tables in one transaction, and fails as a whole if the result is not
-- complete: nothing is left half-built. Source writes wait until it ends; reads continue.
-- Migration 0006 then creates the indexes on the filled table.
SET LOCAL lock_timeout = '5s';
SET LOCAL board.initial_build = 'on';

-- Every source table that has a board trigger, which is every table a flat row is computed from. SHARE lets reads
-- through and makes writers wait, so no source change can commit while the rows are computed. The lock timeout
-- applies: a busy table fails the build at once instead of queueing behind its writers.
DO $$
DECLARE
  source_table regclass;
BEGIN
  FOR source_table IN
    SELECT DISTINCT source_trigger.tgrelid::regclass
      FROM pg_trigger source_trigger
      JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
     WHERE trigger_function.pronamespace = to_regnamespace('board') AND NOT source_trigger.tgisinternal
     ORDER BY 1
  LOOP
    EXECUTE format('LOCK TABLE %s IN SHARE MODE', source_table);
  END LOOP;
END $$;

-- A queue worker that is already running waits, so no flat row is written by two transactions at once.
LOCK TABLE board.eagle_row IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  chunk_ids        text[];
  last_id          text;
  source_eagles    bigint;
  flat_rows        bigint;
  eagles_per_chunk CONSTANT int := 500;
BEGIN
  LOOP
    SELECT array_agg(source_page.id::text), max(source_page.id) INTO chunk_ids, last_id
      FROM (SELECT source_row.id FROM herd.eagle source_row
             WHERE last_id IS NULL OR source_row.id > last_id
             ORDER BY source_row.id LIMIT eagles_per_chunk) source_page;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.sync_eagle_rows(chunk_ids);
  END LOOP;

  DELETE FROM board.eagle_row board_row
   WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row WHERE source_row.id::text = board_row.eagle_id);

  -- Every eagle was just written from the committed source data, so queued work is done. Rows a running worker
  -- holds are left to it: syncing them again changes nothing.
  DELETE FROM board.eagle_sync_queue
   WHERE id IN (SELECT id FROM board.eagle_sync_queue FOR UPDATE SKIP LOCKED);

  -- The build logged one change for each eagle. A service that is already polling gets one row instead, which
  -- tells it to fetch everything again, as board.rebuild() does.
  DELETE FROM board.change_log WHERE transaction_id = pg_current_xact_id();
  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (2, '0', 'U', ARRAY['entities:*'], 2);

  SELECT count(*) INTO source_eagles FROM herd.eagle;
  SELECT count(*) INTO flat_rows FROM board.eagle_row;
  IF flat_rows <> source_eagles THEN
    RAISE EXCEPTION 'board initial build failed: % eagles and % flat rows', source_eagles, flat_rows;
  END IF;
END $$;
