SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE PROCEDURE board.rebuild(eagles_per_transaction int DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  chunk_ids    text[];
  last_id      text;
  logged_rows  int := 0;
  chunks_done  int := 0;
  eagles_done  bigint := 0;
  started_at   CONSTANT timestamptz := clock_timestamp();
  chunks_per_progress_notice CONSTANT int := 20;
BEGIN
  IF eagles_per_transaction IS NULL OR eagles_per_transaction < 1 OR eagles_per_transaction > 5000 THEN
    RAISE EXCEPTION 'rebuild chunk must be between 1 and 5000';
  END IF;

  LOOP
    EXECUTE 'SELECT array_agg(source_page.{{i:eagle.id}}::text), max(source_page.{{i:eagle.id}})
               FROM (SELECT source_row.{{i:eagle.id}} FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                      WHERE $1::text IS NULL OR source_row.{{i:eagle.id}} > $1
                      ORDER BY source_row.{{i:eagle.id}} LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_transaction;
    EXIT WHEN chunk_ids IS NULL;
    logged_rows := logged_rows + board.sync_eagle_rows(chunk_ids);
    COMMIT;
    chunks_done := chunks_done + 1;
    eagles_done := eagles_done + cardinality(chunk_ids);
    IF chunks_done % chunks_per_progress_notice = 0 THEN
      RAISE NOTICE 'board.rebuild: % eagles done, % rows changed, % elapsed',
                   eagles_done, logged_rows, date_trunc('second', clock_timestamp() - started_at);
    END IF;
  END LOOP;

  LOOP
    SELECT array_agg(leftover.eagle_id) INTO chunk_ids
      FROM (SELECT board_row.eagle_id FROM board.eagle_row board_row
             WHERE NOT EXISTS (SELECT 1 FROM {{i:eagle@schema}}.{{i:eagle}} source_row WHERE source_row.{{i:eagle.id}} = board_row.eagle_id)
             ORDER BY board_row.eagle_id LIMIT eagles_per_transaction) leftover;
    EXIT WHEN chunk_ids IS NULL;
    logged_rows := logged_rows + board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (3, '0', 'U', ARRAY['entities:*'], 2);
  RAISE NOTICE 'board.rebuild: % rows changed', logged_rows;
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
    EXECUTE 'SELECT array_agg(source_page.{{i:eagle.id}}::text), max(source_page.{{i:eagle.id}})
               FROM (SELECT source_row.{{i:eagle.id}} FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                      WHERE $1::text IS NULL OR source_row.{{i:eagle.id}} > $1
                      ORDER BY source_row.{{i:eagle.id}} LIMIT $2) source_page'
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
    RETURNING change_log_row.transaction_id::text::bigint AS transaction_id
  ), cleanup_progress AS (
    UPDATE board.change_log_cleanup
       SET highest_deleted_transaction_id =
             greatest(highest_deleted_transaction_id, (SELECT max(transaction_id) FROM deleted_rows))
     WHERE EXISTS (SELECT 1 FROM deleted_rows)
  )
  SELECT count(*) FROM deleted_rows;
$$;

-- For the job that replaces the source tables: call it once the new tables are in place, outside a transaction.
-- The new tables have no board triggers and the board saw nothing of how they were filled, so this puts the
-- triggers back, creates every source index the board needs and the new tables lack, and recomputes every flat row. Changes written between the
-- replacement and this call are covered, because the rebuild starts after the triggers are back.
-- The service keeps running; open boards are updated as rows change. Safe to run again.
CREATE OR REPLACE PROCEDURE board.restore_after_source_replacement(eagles_per_transaction int DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  problems text;
BEGIN
  PERFORM board.install_expected_source_triggers();
  COMMIT;

  PERFORM board.create_missing_source_indexes();
  COMMIT;

  -- Without the lookup indexes every trigger and the rebuild itself would scan whole tables.
  SELECT string_agg(format('%s.%s %s: %s', schema, "table", "column", problem), '; ') INTO problems
    FROM board.index_problems;
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'board triggers are back, but the rebuild was not started: %. Create the indexes and call again', problems;
  END IF;

  CALL board.rebuild(eagles_per_transaction);
  COMMIT;

  SELECT string_agg(format('%s.%s %s: %s', schema, "table", trigger, problem), '; ') INTO problems
    FROM board.trigger_problems;
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'board was rebuilt, but source triggers are not as expected: %', problems;
  END IF;
END $$;
