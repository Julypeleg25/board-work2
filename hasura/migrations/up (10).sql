-- board sync queue
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION board.inline_limit() RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT greatest(0, coalesce(nullif(current_setting('board.inline_limit', true), '')::int, 200))
$$;

CREATE OR REPLACE FUNCTION board.queue_eagles(eagle_ids text[])
RETURNS void LANGUAGE sql AS $$
  INSERT INTO board.eagle_sync_queue (eagle_id) SELECT queued_id FROM unnest(eagle_ids) queued_id;
$$;

CREATE OR REPLACE FUNCTION board.sync_or_queue_eagles(eagle_ids text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  inline_sync_limit int := board.inline_limit();
BEGIN
  IF coalesce(cardinality(eagle_ids), 0) = 0 THEN RETURN; END IF;
  IF cardinality(eagle_ids) > inline_sync_limit THEN
    PERFORM board.queue_eagles(eagle_ids);
    RETURN;
  END IF;
  BEGIN
    PERFORM board.sync_eagle_rows(eagle_ids);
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
          UPDATE board.eagle_sync_queue SET failed_attempts = failed_attempts + 1 WHERE id = queue_row.id;
        END;
      END LOOP;
    END;
  END IF;

  FOR queue_row IN
    SELECT id, eagle_id FROM board.eagle_sync_queue
     WHERE failed_attempts > 0 AND id <> ALL(fresh_queue_row_ids)
     ORDER BY failed_attempts, id LIMIT greatest(max_eagles - cardinality(fresh_queue_row_ids), 0)
       FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      PERFORM board.sync_queue_rows(ARRAY[queue_row.id], ARRAY[queue_row.eagle_id]);
      synced_queue_row_count := synced_queue_row_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'board: queued eagle % could not be synced: %', queue_row.eagle_id, SQLERRM;
      UPDATE board.eagle_sync_queue SET failed_attempts = failed_attempts + 1 WHERE id = queue_row.id;
    END;
  END LOOP;
  RETURN synced_queue_row_count;
END $$;

-- Counts the flat rows a sync would insert or change, copied and joined columns alike, and keeps none of it: each
-- chunk runs the real board.sync_eagle_rows() and is rolled back. Costs about a rebuild; needs a top-level CALL.
