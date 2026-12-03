-- Synthetic Herd database: 13-board-maintenance.sql
DROP FUNCTION IF EXISTS board.sync_queue_rows(bigint[], text[]);

-- Ends a refresh of eagles whose advisory locks the caller holds: removes each request that is still the one read
-- before the refresh. A request that changed meanwhile, or that a source write is changing right now (its row is
-- locked), stays for another pass. Neither statement waits for a source write.
CREATE OR REPLACE FUNCTION board.complete_eagle_sync(eagle_ids text[], observed_revisions bigint[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM board.eagle_sync_queue pending
   USING (SELECT queue_row.eagle_id
            FROM board.eagle_sync_queue queue_row
            JOIN unnest(eagle_ids, observed_revisions) observed(eagle_id, revision)
              ON observed.eagle_id = queue_row.eagle_id AND observed.revision = queue_row.revision
           ORDER BY queue_row.eagle_id
             FOR UPDATE OF queue_row SKIP LOCKED) served
   WHERE pending.eagle_id = served.eagle_id;

  -- What is left was requested again during this refresh: its waiting time starts at that request.
  UPDATE board.eagle_sync_queue pending SET queued_at = pending.requested_at
    FROM (SELECT newer_row.eagle_id FROM board.eagle_sync_queue newer_row
           WHERE newer_row.eagle_id = ANY(eagle_ids) AND newer_row.queued_at < newer_row.requested_at
           ORDER BY newer_row.eagle_id FOR UPDATE SKIP LOCKED) newer
   WHERE pending.eagle_id = newer.eagle_id;
END $$;

-- Refreshes eagles whose advisory locks the caller holds and whose revisions it read after taking those locks.
CREATE OR REPLACE FUNCTION board.sync_queue_rows(eagle_ids text[], observed_revisions bigint[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM board.sync_eagle_rows(eagle_ids);
  INSERT INTO board.change_log (kind, eagle_id, operation, keys, impact)
    SELECT 0, queued_id, 'U', ARRAY['eagle:' || queued_id], 2 FROM unnest(eagle_ids) queued_id;
  PERFORM board.complete_eagle_sync(eagle_ids, observed_revisions);
END $$;

-- Counts a failed refresh against the request that was attempted; a newer request keeps its clean slate.
CREATE OR REPLACE FUNCTION board.note_failed_eagle_sync(failed_eagle_id text, attempted_revision bigint)
RETURNS void LANGUAGE sql AS $$
  UPDATE board.eagle_sync_queue pending
     SET failed_attempts = pending.failed_attempts + 1, last_failed_at = clock_timestamp()
    FROM (SELECT attempted.eagle_id FROM board.eagle_sync_queue attempted
           WHERE attempted.eagle_id = failed_eagle_id AND attempted.revision = attempted_revision
             FOR UPDATE SKIP LOCKED) attempted_row
   WHERE pending.eagle_id = attempted_row.eagle_id;
$$;

-- One pass of a worker: refreshes up to max_eagles pending eagles and returns how many it refreshed. Call it in its
-- own READ COMMITTED transaction; the refreshed rows, their change-log rows and the removal of the served requests
-- commit together, so a crash before commit leaves every request in place.
--   * An eagle is claimed with pg_try_advisory_xact_lock, the lock board.sync_eagle_rows() takes: an eagle another
--     worker is refreshing is skipped, never waited for, and no two workers compute the same eagle at once.
--   * Revisions are read after the locks are held, and a request is removed only if its revision is unchanged.
--   * A failing eagle is retried alone, after 5 s, 10 s, 20 s ... up to 5 minutes, and never holds up the others.
--     A new request for it clears its failures and is tried on the next pass.
CREATE OR REPLACE FUNCTION board.sync_queued_eagles(max_eagles int DEFAULT 500) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  candidate          record;
  examined           int := 0;
  claimed_eagle_ids  text[] := '{}';
  fresh_eagle_ids    text[];
  fresh_revisions    bigint[];
  attempted_revision bigint;
  synced_eagle_count int := 0;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'board.sync_queued_eagles must run under READ COMMITTED isolation' USING ERRCODE='25001';
  END IF;

  FOR candidate IN
    SELECT eagle_id FROM board.eagle_sync_queue WHERE failed_attempts = 0 ORDER BY queued_at, eagle_id
  LOOP
    EXIT WHEN cardinality(claimed_eagle_ids) >= max_eagles OR examined >= max_eagles * 8;
    examined := examined + 1;
    IF pg_try_advisory_xact_lock(board.eagle_lock_key(candidate.eagle_id)) THEN
      claimed_eagle_ids := claimed_eagle_ids || candidate.eagle_id;
    END IF;
  END LOOP;

  -- A new statement, so a new snapshot: it sees everything committed before the locks were granted, including the
  -- work of a worker that held one of them a moment ago.
  SELECT array_agg(eagle_id ORDER BY eagle_id), array_agg(revision ORDER BY eagle_id)
    INTO fresh_eagle_ids, fresh_revisions
    FROM board.eagle_sync_queue WHERE eagle_id = ANY(claimed_eagle_ids) AND failed_attempts = 0;

  IF fresh_eagle_ids IS NOT NULL THEN
    BEGIN
      PERFORM board.sync_queue_rows(fresh_eagle_ids, fresh_revisions);
      synced_eagle_count := cardinality(fresh_eagle_ids);
    EXCEPTION WHEN OTHERS THEN
      FOR item_index IN 1 .. cardinality(fresh_eagle_ids) LOOP
        BEGIN
          PERFORM board.sync_queue_rows(ARRAY[fresh_eagle_ids[item_index]], ARRAY[fresh_revisions[item_index]]);
          synced_eagle_count := synced_eagle_count + 1;
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'board: queued eagle % could not be synced: %', fresh_eagle_ids[item_index], SQLERRM;
          PERFORM board.note_failed_eagle_sync(fresh_eagle_ids[item_index], fresh_revisions[item_index]);
        END;
      END LOOP;
    END;
  END IF;

  FOR candidate IN
    SELECT eagle_id FROM board.eagle_sync_queue
     WHERE failed_attempts > 0
       AND last_failed_at <= now() - make_interval(secs => least(300, 5 * power(2, least(failed_attempts, 7) - 1)))
     ORDER BY last_failed_at, eagle_id
     LIMIT greatest(max_eagles - coalesce(cardinality(fresh_eagle_ids), 0), 0)
  LOOP
    CONTINUE WHEN NOT pg_try_advisory_xact_lock(board.eagle_lock_key(candidate.eagle_id));
    SELECT revision INTO attempted_revision FROM board.eagle_sync_queue
     WHERE eagle_id = candidate.eagle_id AND failed_attempts > 0;
    CONTINUE WHEN NOT FOUND;
    BEGIN
      PERFORM board.sync_queue_rows(ARRAY[candidate.eagle_id], ARRAY[attempted_revision]);
      synced_eagle_count := synced_eagle_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'board: queued eagle % could not be synced: %', candidate.eagle_id, SQLERRM;
      PERFORM board.note_failed_eagle_sync(candidate.eagle_id, attempted_revision);
    END;
  END LOOP;
  RETURN synced_eagle_count;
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
    RETURNING change_log_row.transaction_id::text::bigint AS transaction_id
  ), cleanup_progress AS (
    UPDATE board.change_log_cleanup
       SET highest_deleted_transaction_id =
             greatest(highest_deleted_transaction_id, (SELECT max(transaction_id) FROM deleted_rows))
     WHERE EXISTS (SELECT 1 FROM deleted_rows)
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
       (SELECT min(queued_at) FROM board.eagle_sync_queue WHERE failed_attempts = 0) AS oldest_queued_at,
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
