SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION board.inline_limit() RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT greatest(0, coalesce(nullif(current_setting('board.inline_limit', true), '')::int, 200))
$$;

CREATE OR REPLACE FUNCTION board.queue_eagles(eagle_ids text[])
RETURNS void LANGUAGE sql AS $$
  INSERT INTO board.eagle_sync_queue (eagle_id) SELECT queued_id FROM unnest(eagle_ids) queued_id;
$$;

-- Called by the source triggers, inside the source transaction. Small changes are synced at once; large ones, and
-- any whose eagle is being synced by another transaction right now, are queued and synced after commit. A source
-- write therefore never waits for a board lock and cannot deadlock on one.
CREATE OR REPLACE FUNCTION board.sync_or_queue_eagles(eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(cardinality(eagle_ids), 0) = 0 THEN RETURN; END IF;
  IF cardinality(eagle_ids) > board.inline_limit() THEN
    PERFORM board.queue_eagles(eagle_ids);
    RETURN;
  END IF;
  BEGIN
    IF (SELECT bool_and(pg_try_advisory_xact_lock(lock_keys.lock_key))
          FROM (SELECT DISTINCT board.eagle_lock_key(eagle_id) AS lock_key FROM unnest(eagle_ids) eagle_id) lock_keys)
    THEN
      PERFORM board.write_eagle_rows(eagle_ids);
    ELSE
      PERFORM board.queue_eagles(eagle_ids);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'board: sync of % eagles failed and was queued: %', cardinality(eagle_ids), SQLERRM;
    PERFORM board.queue_eagles(eagle_ids);
  END;
END $$;

CREATE OR REPLACE FUNCTION board.log_entity_data_changes(eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(cardinality(eagle_ids), 0) = 0 THEN RETURN; END IF;
  BEGIN
    INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact)
      SELECT 0, changed_id, 'U', ARRAY['eagle:' || changed_id], 2 FROM unnest(eagle_ids) changed_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'board: entity-data change of % eagles could not be logged and was queued: %', cardinality(eagle_ids), SQLERRM;
    PERFORM board.queue_eagles(eagle_ids);
  END;
END $$;

CREATE OR REPLACE FUNCTION board.sync_queue_rows(queue_row_ids bigint[], eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM board.sync_eagle_rows(eagle_ids);
  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact)
    SELECT 0, queued_id, 'U', ARRAY['eagle:' || queued_id], 2 FROM unnest(eagle_ids) queued_id;
  DELETE FROM board.eagle_sync_queue WHERE id = ANY(queue_row_ids);
END $$;

-- Keeps failed rows queued and delays their next attempt: 2s, 4s, 8s ... up to 5 minutes. A failing eagle is retried
-- for as long as it stays queued, without taking a slot in every batch.
CREATE OR REPLACE FUNCTION board.defer_queue_rows(queue_row_ids bigint[])
RETURNS void LANGUAGE sql AS $$
  UPDATE board.eagle_sync_queue
     SET failed_attempts = failed_attempts + 1,
         retry_at = clock_timestamp() + least(power(2, least(failed_attempts + 1, 9))::int, 300) * interval '1 second'
   WHERE id = ANY(queue_row_ids);
$$;

CREATE OR REPLACE FUNCTION board.sync_queued_eagle_or_defer(queue_row_ids bigint[], queued_eagle_id text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM board.sync_queue_rows(queue_row_ids, ARRAY[queued_eagle_id]);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'board: queued eagle % could not be synced: %', queued_eagle_id, SQLERRM;
  PERFORM board.defer_queue_rows(queue_row_ids);
END $$;

-- Takes the oldest max_queue_rows queue rows that are due, plus every other unlocked row of the same eagles, so each
-- eagle is synced once however often it was queued. Eagles that never failed are synced as one batch, and one by one
-- if the batch fails; eagles that failed before are synced one by one. A row leaves the queue in the transaction
-- that synced its eagle; a failed one stays, deferred.
-- Returns the number of queue rows taken, synced or deferred: less than max_queue_rows means no more rows are due.
-- A cancelled statement, including a statement timeout, is not caught here: the transaction rolls back, every row
-- stays queued, and the caller retries with fewer rows.
CREATE OR REPLACE FUNCTION board.sync_queued_eagles(max_queue_rows int DEFAULT 500) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  due_eagle_ids   text[];
  queued_eagle    record;
  fresh_row_ids   bigint[] := '{}';
  fresh_eagle_ids text[]   := '{}';
  taken_row_count int      := 0;
BEGIN
  SELECT array_agg(DISTINCT due_row.eagle_id) INTO due_eagle_ids
    FROM (SELECT eagle_id FROM board.eagle_sync_queue
           WHERE retry_at IS NULL OR retry_at <= clock_timestamp()
           ORDER BY id LIMIT max_queue_rows FOR UPDATE SKIP LOCKED) due_row;
  IF due_eagle_ids IS NULL THEN RETURN 0; END IF;

  -- Rows locked here were committed before the syncs below read the source data, so those syncs cover them.
  FOR queued_eagle IN
    SELECT taken_row.eagle_id, array_agg(taken_row.id) AS row_ids, bool_or(taken_row.failed_attempts > 0) AS failed_before
      FROM (SELECT id, eagle_id, failed_attempts FROM board.eagle_sync_queue
             WHERE eagle_id = ANY(due_eagle_ids) FOR UPDATE SKIP LOCKED) taken_row
     GROUP BY taken_row.eagle_id
  LOOP
    taken_row_count := taken_row_count + cardinality(queued_eagle.row_ids);
    IF queued_eagle.failed_before THEN
      PERFORM board.sync_queued_eagle_or_defer(queued_eagle.row_ids, queued_eagle.eagle_id);
    ELSE
      fresh_row_ids   := fresh_row_ids || queued_eagle.row_ids;
      fresh_eagle_ids := fresh_eagle_ids || queued_eagle.eagle_id;
    END IF;
  END LOOP;

  IF cardinality(fresh_row_ids) > 0 THEN
    BEGIN
      PERFORM board.sync_queue_rows(fresh_row_ids, fresh_eagle_ids);
    EXCEPTION WHEN OTHERS THEN
      FOR queued_eagle IN
        SELECT eagle_id, array_agg(id) AS row_ids FROM board.eagle_sync_queue
         WHERE id = ANY(fresh_row_ids) GROUP BY eagle_id
      LOOP
        PERFORM board.sync_queued_eagle_or_defer(queued_eagle.row_ids, queued_eagle.eagle_id);
      END LOOP;
    END;
  END IF;
  RETURN taken_row_count;
END $$;

-- For the worker, after a single-row call was cancelled: defers the eagle that call would have taken, so the rows
-- behind it are reached. Returns that eagle, or NULL when nothing is due.
CREATE OR REPLACE FUNCTION board.defer_next_queued_eagle() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  next_eagle_id text;
BEGIN
  SELECT eagle_id INTO next_eagle_id FROM board.eagle_sync_queue
   WHERE retry_at IS NULL OR retry_at <= clock_timestamp()
   ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF next_eagle_id IS NULL THEN RETURN NULL; END IF;
  PERFORM board.defer_queue_rows(ARRAY(SELECT id FROM board.eagle_sync_queue
                                        WHERE eagle_id = next_eagle_id FOR UPDATE SKIP LOCKED));
  RETURN next_eagle_id;
END $$;
