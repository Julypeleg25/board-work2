-- Fills board.eagle_row from the source tables in ONE transaction, and fails as a whole if the result is not
-- complete: nothing is left half-built. Source writes wait until it ends.
-- Migration board_finish_build then creates the indexes on the filled table.

-- Every table the flat row is computed from. SHARE lets reads through and makes writers wait, so no source change can
-- commit while the rows are computed and none needs a per-eagle lock. The build waits for a busy table as long as
-- the lock timeout the database service sets for the migration transaction, then fails.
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
-- A sync queue drain that is already running waits, so no row is written by two transactions at once; reads continue.
LOCK TABLE board.eagle_row IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  chunk_ids        text[];
  last_id          text;
  source_eagles    bigint;
  flat_rows        bigint;
  -- Set by the database service for the migration transaction, from its setting for the build chunk.
  eagles_per_chunk CONSTANT int := current_setting('board.eagles_per_build_chunk')::int;
BEGIN
  LOOP
    EXECUTE 'SELECT array_agg(source_page.id::text), max(source_page.id)
               FROM (SELECT source_row.id FROM herd.eagle source_row
                      WHERE $1::text IS NULL OR source_row.id > $1
                      ORDER BY source_row.id LIMIT $2) source_page'
       INTO chunk_ids, last_id USING last_id, eagles_per_chunk;
    EXIT WHEN chunk_ids IS NULL;
    PERFORM board.write_eagle_rows(chunk_ids, log_changes => false);
  END LOOP;

  -- Every eagle was just written from the committed source data, so queued work is done. Rows a running drain
  -- holds are left to it: syncing them again changes nothing.
  DELETE FROM board.eagle_sync_queue
   WHERE id IN (SELECT id FROM board.eagle_sync_queue FOR UPDATE SKIP LOCKED);

  SELECT count(*) INTO source_eagles FROM herd.eagle;
  SELECT count(*) INTO flat_rows FROM board.eagle_row;
  IF flat_rows <> source_eagles THEN
    RAISE EXCEPTION 'board initial build failed: % eagles and % flat rows', source_eagles, flat_rows;
  END IF;
END $$;
