-- board maintenance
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
    EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
               FROM (SELECT source_row.id FROM herd.eagle source_row
                      WHERE $1::text IS NULL OR source_row.id > $1
                      ORDER BY source_row.id LIMIT $2) source_page'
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
             WHERE NOT EXISTS (SELECT 1 FROM herd.eagle source_row WHERE source_row.id = board_row.eagle_id)
             ORDER BY board_row.eagle_id LIMIT eagles_per_transaction) leftover;
    EXIT WHEN chunk_ids IS NULL;
    logged_rows := logged_rows + board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (3, '0', 'U', ARRAY['entities:*'], 2);
  RAISE NOTICE 'board.rebuild: % rows changed', logged_rows;
END $$;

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
    RETURNING change_log_row.transaction_id::text::bigint AS transaction_id
  ), cleanup_progress AS (
    UPDATE board.change_log_cleanup
       SET highest_deleted_transaction_id =
             greatest(highest_deleted_transaction_id, (SELECT max(transaction_id) FROM deleted_rows))
     WHERE EXISTS (SELECT 1 FROM deleted_rows)
  )
  SELECT count(*) FROM deleted_rows;
$$;
