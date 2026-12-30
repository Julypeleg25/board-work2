-- The rebuild of the flat table and the cleanup of the change log.

-- Recomputes every flat row from the source tables and writes the ones that differ, then removes the flat rows whose
-- eagle no longer exists. Commits after each chunk, so it needs a top-level CALL. Source writes continue.
CREATE OR REPLACE PROCEDURE board.rebuild(eagles_per_transaction int DEFAULT 500)
LANGUAGE plpgsql AS $$
DECLARE
  chunk_ids text[];
  last_id   text;
BEGIN
  LOOP
    EXECUTE 'SELECT array_agg(source_page.{{i:eagle.id}}::text), max(source_page.{{i:eagle.id}})
               FROM (SELECT source_row.{{i:eagle.id}} FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                      WHERE $1::text IS NULL OR source_row.{{i:eagle.id}} > $1
                      ORDER BY source_row.{{i:eagle.id}} LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_transaction;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  LOOP
    SELECT array_agg(leftover.eagle_id) INTO chunk_ids
      FROM (SELECT board_row.eagle_id FROM board.eagle_row board_row
             WHERE NOT EXISTS (SELECT 1 FROM {{i:eagle@schema}}.{{i:eagle}} source_row
                                WHERE source_row.{{i:eagle.id}} = board_row.eagle_id)
             ORDER BY board_row.eagle_id LIMIT eagles_per_transaction) leftover;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.sync_eagle_rows(chunk_ids);
    COMMIT;
  END LOOP;

  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact) VALUES (2, '0', 'U', ARRAY['entities:*'], 2);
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
