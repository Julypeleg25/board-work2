-- The rebuilds of the flat table and the change-log cleanup.

-- Recomputes every flat row from the source tables and writes the ones that differ, then removes the flat rows whose
-- eagle no longer exists. Commits after each chunk, so it needs a top-level CALL. Source writes continue.
CREATE OR REPLACE PROCEDURE board.rebuild(eagles_per_transaction int DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  chunk_ids text[];
  last_id   text;
BEGIN
  LOOP
    EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
               FROM (SELECT source_row.id FROM herd.eagle source_row
                      WHERE $1::text IS NULL OR source_row.id > $1
                      ORDER BY source_row.id LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_transaction;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  LOOP
    SELECT array_agg(leftover.eagle_id) INTO chunk_ids
      FROM (SELECT board_row.eagle_id FROM board.eagle_row board_row
             WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row
                                WHERE source_row.id = board_row.eagle_id)
             ORDER BY board_row.eagle_id LIMIT eagles_per_transaction) leftover;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (2, '0', 'U', ARRAY['entities:*'], 2);
END $$;

-- Computes every flat row again in the transaction of the caller, with source writes waiting until it ends, so no
-- reader sees a mix of old and new rows. Writes the rows that differ, removes the rows whose eagle no longer
-- exists, and fails as a whole if the result is not complete.
-- With log_changes it writes a change-log row for each row it corrects, which is what refreshes the open boards,
-- and the row that makes every client check its watched eagles. The migration board_source_triggers calls it, and
-- passes false when the flat table is empty: no board is open on it then.
CREATE OR REPLACE FUNCTION board.rebuild_blocking_source_writes(eagles_per_chunk int, log_changes boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  chunk_ids     text[];
  last_id       text;
  source_eagles bigint;
  flat_rows     bigint;
BEGIN
  -- Every table the flat row is computed from. SHARE lets reads through and makes writers wait, so no source change
  -- can commit while the rows are computed and none needs a per-eagle lock. A busy table is waited for as long as
  -- the lock timeout of the transaction allows.
  LOCK TABLE herd.eagle IN SHARE MODE;
  LOCK TABLE herd.moose IN SHARE MODE;
  LOCK TABLE herd.otter IN SHARE MODE;
  LOCK TABLE herd.fox IN SHARE MODE;
  LOCK TABLE herd.boar IN SHARE MODE;
  LOCK TABLE herd.wolf IN SHARE MODE;
  LOCK TABLE herd.hawk IN SHARE MODE;
  LOCK TABLE herd.elephant IN SHARE MODE;
  LOCK TABLE zoo.hornet_main IN SHARE MODE;
  LOCK TABLE herd."eaglePolicy" IN SHARE MODE;
  LOCK TABLE herd."eagleScore" IN SHARE MODE;
  -- A sync queue drain that is already running waits, so no row is written by two transactions at once; reads
  -- continue.
  LOCK TABLE board.eagle_row IN SHARE ROW EXCLUSIVE MODE;

  LOOP
    EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
               FROM (SELECT source_row.id FROM herd.eagle source_row
                      WHERE $1::text IS NULL OR source_row.id > $1
                      ORDER BY source_row.id LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_chunk;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.write_eagle_rows(chunk_ids, log_changes => log_changes);
  END LOOP;

  LOOP
    SELECT array_agg(leftover.eagle_id) INTO chunk_ids
      FROM (SELECT board_row.eagle_id FROM board.eagle_row board_row
             WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row
                                WHERE source_row.id = board_row.eagle_id)
             ORDER BY board_row.eagle_id LIMIT eagles_per_chunk) leftover;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.write_eagle_rows(chunk_ids, log_changes => log_changes);
  END LOOP;

  -- Every eagle was just written from the committed source data, so queued work is done. Rows a running drain
  -- holds are left to it: syncing them again changes nothing.
  DELETE FROM board.eagle_sync_queue
   WHERE id IN (SELECT id FROM board.eagle_sync_queue FOR UPDATE SKIP LOCKED);

  SELECT count(*) INTO source_eagles FROM herd.eagle;
  SELECT count(*) INTO flat_rows FROM board.eagle_row;
  IF flat_rows <> source_eagles THEN
    RAISE EXCEPTION 'board rebuild failed: % eagles and % flat rows', source_eagles, flat_rows;
  END IF;

  IF log_changes THEN
    INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (2, '0', 'U', ARRAY['entities:*'], 2);
  END IF;
END $$;

-- Deletes at most max_rows change-log rows that are older than the retention period, the oldest first, and returns
-- how many it deleted. A row another transaction holds is left for the next call.
CREATE OR REPLACE FUNCTION board.delete_expired_change_log_rows(
  max_rows integer, retention_period interval DEFAULT '1 day')
RETURNS bigint LANGUAGE sql AS $$
  WITH expired_rows AS (
    SELECT sequence FROM board.change_log WHERE changed_at < now() - retention_period
     ORDER BY changed_at, sequence LIMIT max_rows FOR UPDATE SKIP LOCKED
  ), deleted_rows AS (
    DELETE FROM board.change_log change_log_row USING expired_rows
     WHERE change_log_row.sequence = expired_rows.sequence
    RETURNING 1
  )
  SELECT count(*) FROM deleted_rows;
$$;
