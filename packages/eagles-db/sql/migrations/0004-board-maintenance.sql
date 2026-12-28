-- Synthetic Herd database: migrations/0004-board-maintenance.sql
CREATE OR REPLACE FUNCTION board.sync_queue_rows(queue_row_ids bigint[], eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM board.sync_eagle_rows(eagle_ids);
  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact)
    SELECT 0, queued_id, 'U', ARRAY['eagle:' || queued_id], 2 FROM unnest(eagle_ids) queued_id;
  DELETE FROM board.eagle_sync_queue WHERE id = ANY(queue_row_ids);
END $$;

-- How long a queue row that failed waits before board.sync_queued_eagles() tries it again: the base delay for each
-- failed attempt, at most 30 times the base (5 minutes by default). Without it a row that can never be synced
-- would be tried, and its warning logged, at every drain. SET board.queue_retry_delay changes the base.
CREATE OR REPLACE FUNCTION board.queue_retry_delay(failed_attempts int) RETURNS interval
LANGUAGE sql STABLE AS $$
  SELECT least(failed_attempts, 30)
         * coalesce(nullif(current_setting('board.queue_retry_delay', true), '')::interval, interval '10 seconds')
$$;

CREATE OR REPLACE FUNCTION board.sync_queued_eagles(max_eagles int DEFAULT 500) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  fresh_queue_row_ids    bigint[];
  fresh_eagle_ids        text[];
  queue_row              record;
  synced_queue_row_count int := 0;
BEGIN
  SELECT coalesce(array_agg(taken.id), '{}'), array_agg(DISTINCT taken.eagle_id) INTO fresh_queue_row_ids, fresh_eagle_ids
    FROM (SELECT id, eagle_id FROM board.eagle_sync_queue
           WHERE failed_attempts = 0
           ORDER BY id LIMIT max_eagles FOR UPDATE SKIP LOCKED) taken;

  IF cardinality(fresh_queue_row_ids) > 0 THEN
    BEGIN
      PERFORM board.sync_queue_rows(fresh_queue_row_ids, fresh_eagle_ids);
      synced_queue_row_count := cardinality(fresh_queue_row_ids);
    EXCEPTION WHEN OTHERS THEN
      FOR queue_row IN SELECT id, eagle_id FROM board.eagle_sync_queue WHERE id = ANY(fresh_queue_row_ids) LOOP
        BEGIN
          PERFORM board.sync_queue_rows(ARRAY[queue_row.id], ARRAY[queue_row.eagle_id]);
          synced_queue_row_count := synced_queue_row_count + 1;
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'board: queued eagle % could not be synced: %', queue_row.eagle_id, SQLERRM;
          UPDATE board.eagle_sync_queue SET failed_attempts = failed_attempts + 1, updated_at = clock_timestamp() WHERE id = queue_row.id;
        END;
      END LOOP;
    END;
  END IF;

  FOR queue_row IN
    SELECT id, eagle_id FROM board.eagle_sync_queue
     WHERE failed_attempts > 0 AND id <> ALL(fresh_queue_row_ids)
       AND updated_at <= clock_timestamp() - board.queue_retry_delay(failed_attempts)
     ORDER BY failed_attempts, id LIMIT greatest(max_eagles - cardinality(fresh_queue_row_ids), 0)
       FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      PERFORM board.sync_queue_rows(ARRAY[queue_row.id], ARRAY[queue_row.eagle_id]);
      synced_queue_row_count := synced_queue_row_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'board: queued eagle % could not be synced: %', queue_row.eagle_id, SQLERRM;
      UPDATE board.eagle_sync_queue SET failed_attempts = failed_attempts + 1, updated_at = clock_timestamp() WHERE id = queue_row.id;
    END;
  END LOOP;
  RETURN synced_queue_row_count;
END $$;

-- Counts the flat rows a sync would insert or change, copied and joined columns alike, and keeps none of it: each
-- chunk runs the real board.sync_eagle_rows() and is rolled back. Costs about a rebuild; needs a top-level CALL.
CREATE OR REPLACE PROCEDURE board.count_stale_rows(INOUT stale_rows bigint, eagles_per_transaction int DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  chunk_ids text[];
  last_id   text;
BEGIN
  stale_rows := 0;
  LOOP
    EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
               FROM (SELECT source_row.id FROM herd.eagle source_row
                      WHERE $1::text IS NULL OR source_row.id > $1
                      ORDER BY source_row.id LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_transaction;
    EXIT WHEN chunk_ids IS NULL;
    stale_rows := stale_rows + board.sync_eagle_rows(chunk_ids);
    ROLLBACK;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION board.delete_expired_change_log_rows(batch_size integer,
                                                                retention_period interval DEFAULT '1 day')
RETURNS bigint LANGUAGE sql AS $$
  WITH expired_rows AS (
    SELECT sequence FROM board.change_log WHERE changed_at < now() - retention_period
     ORDER BY changed_at, sequence LIMIT batch_size FOR UPDATE SKIP LOCKED
  ), deleted_rows AS (
    DELETE FROM board.change_log change_log_row USING expired_rows
     WHERE change_log_row.sequence = expired_rows.sequence
    RETURNING 1
  )
  SELECT count(*) FROM deleted_rows;
$$;

CREATE OR REPLACE VIEW board.trigger_status AS
SELECT source_schema.nspname AS schema, source_table.relname AS "table", trigger_definition.tgname AS trigger,
       trigger_definition.tgenabled AS enabled, trigger_definition.tgenabled = 'A' AS ok
  FROM pg_trigger trigger_definition
  JOIN pg_class source_table ON source_table.oid = trigger_definition.tgrelid
  JOIN pg_namespace source_schema ON source_schema.oid = source_table.relnamespace
 WHERE trigger_definition.tgname LIKE 'board\_%' AND NOT trigger_definition.tgisinternal
 ORDER BY 1, 2, 3;

CREATE OR REPLACE VIEW board.health AS
SELECT (SELECT count(*) FROM board.trigger_status WHERE NOT ok)  AS triggers_not_always,
       (SELECT count(*) FROM board.eagle_sync_queue)          AS queued_eagles,
       (SELECT count(*) FROM board.eagle_sync_queue WHERE failed_attempts > 0) AS failing_eagles,
       (SELECT min(created_at) FROM board.eagle_sync_queue WHERE failed_attempts = 0) AS oldest_queued_at,
       (SELECT max(changed_at) FROM board.change_log)            AS last_change_at,
       (SELECT max(sequence) FROM board.change_log)              AS last_change_sequence,
       (SELECT count(*) FROM board.eagle_row)                    AS eagle_rows,
       (SELECT count(*) FROM herd.eagle)                         AS eagle_source_rows;

CREATE OR REPLACE FUNCTION board.missing_and_leftover_rows(OUT missing bigint, OUT extra bigint)
LANGUAGE sql STABLE AS $$
  SELECT (SELECT count(*) FROM herd.eagle source_row
           WHERE NOT EXISTS (SELECT 1 FROM board.eagle_row board_row WHERE board_row.eagle_id = source_row.id::text)),
         (SELECT count(*) FROM board.eagle_row board_row
           WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row WHERE source_row.id::text = board_row.eagle_id))
$$;
