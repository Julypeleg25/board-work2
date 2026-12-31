-- The rebuilds of the flat table, the restore after the source tables were replaced, and the change-log cleanup.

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
-- exists, fails as a whole if the result is not complete, and closes every open rebuild request.
-- With log_changes it writes a change-log row for each row it corrects, which is what refreshes the open boards,
-- and the row that makes every client check its watched eagles. The initial build passes false: the table is
-- empty and no board is open on it.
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
  UPDATE board.rebuild_request SET finished_at = clock_timestamp() WHERE finished_at IS NULL;
END $$;

-- One step of a rebuild in the background, for the oldest open request that does not block source writes: computes
-- the next eagles after the last one it did, at most max_eagles, and remembers where it stopped. After the last
-- eagle it removes the flat rows whose eagle no longer exists, then tells every reader to fetch again and closes
-- the request. Returns the number of eagles it handled; 0 when no request is open or the request was just closed.
-- Each call is one short transaction, and a step that is interrupted is done again by the next call.
CREATE OR REPLACE FUNCTION board.rebuild_next_eagles(max_eagles int)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  request   board.rebuild_request;
  chunk_ids text[];
  last_id   text;
BEGIN
  SELECT * INTO request FROM board.rebuild_request
   WHERE finished_at IS NULL AND NOT blocks_source_writes
   ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN 0; END IF;

  EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
             FROM (SELECT source_row.id FROM herd.eagle source_row
                    WHERE $1::text IS NULL OR source_row.id > $1
                    ORDER BY source_row.id LIMIT $2) source_page'
     INTO chunk_ids, last_id USING request.last_eagle_id, max_eagles;
  IF chunk_ids IS NOT NULL THEN
    PERFORM board.sync_eagle_rows(chunk_ids);
    UPDATE board.rebuild_request SET last_eagle_id = last_id WHERE id = request.id;
    RETURN cardinality(chunk_ids);
  END IF;

  SELECT array_agg(leftover.eagle_id) INTO chunk_ids
    FROM (SELECT board_row.eagle_id FROM board.eagle_row board_row
           WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row
                              WHERE source_row.id = board_row.eagle_id)
           ORDER BY board_row.eagle_id LIMIT max_eagles) leftover;
  IF chunk_ids IS NOT NULL THEN
    PERFORM board.sync_eagle_rows(chunk_ids);
    RETURN cardinality(chunk_ids);
  END IF;

  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (2, '0', 'U', ARRAY['entities:*'], 2);
  UPDATE board.rebuild_request SET finished_at = clock_timestamp() WHERE id = request.id;
  RETURN 0;
END $$;

-- Makes the board whole on the source tables as they are now, and returns whether it had anything to do. It has when
-- a source trigger is missing, which is the state after the source tables were replaced, or when a request for a
-- rebuild that blocks source writes is open. It then creates the missing source indexes and triggers and computes
-- every flat row again, all in the transaction of the caller. Two callers at once take turns, and the second finds
-- nothing to do.
CREATE OR REPLACE FUNCTION board.restore_on_source_tables(eagles_per_chunk int)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  source       record;
  source_index regclass;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('board.restore_on_source_tables', 0));
  IF NOT EXISTS (SELECT 1 FROM board.missing_source_triggers())
     AND NOT EXISTS (SELECT 1 FROM board.rebuild_request WHERE finished_at IS NULL AND blocks_source_writes)
  THEN
    RETURN false;
  END IF;

  PERFORM board.create_missing_source_indexes();
  PERFORM board.create_missing_source_triggers();

  -- A table that was just created and filled has no statistics, and a GIN index that existed while it was filled
  -- holds its entries in a pending list that every lookup reads through. Autovacuum corrects both, but not before
  -- the rebuild, whose lock on the source tables keeps it out. Measured at 200,000 eagles: without these two steps
  -- the rebuild ran for more than six minutes and was stopped.
  FOR source IN SELECT DISTINCT source_schema, source_table FROM board.expected_source_triggers() LOOP
    EXECUTE format('ANALYZE %I.%I', source.source_schema, source.source_table);
  END LOOP;
  FOR source_index IN
    SELECT index_entry.indexrelid::regclass
      FROM (SELECT DISTINCT source_schema, source_table FROM board.required_source_indexes()) required
      JOIN pg_index index_entry
        ON index_entry.indrelid = to_regclass(format('%I.%I', required.source_schema, required.source_table))
      JOIN pg_class index_class ON index_class.oid = index_entry.indexrelid
      JOIN pg_am access_method ON access_method.oid = index_class.relam
     WHERE access_method.amname = 'gin'
  LOOP
    PERFORM gin_clean_pending_list(source_index);
  END LOOP;

  PERFORM board.rebuild_blocking_source_writes(eagles_per_chunk, log_changes => true);
  RETURN true;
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
