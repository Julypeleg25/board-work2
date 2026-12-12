-- Undo board source indexes

-- Drops the index only when the board install created it; a reused source-owned index is left alone.
-- Non-concurrent, because Hasura applies a migration inside a transaction.
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF obj_description(to_regclass('herd.eagle_elephant_ids_gin'), 'pg_class')
     = 'board install: 14-board-source-indexes.sql' THEN
    DROP INDEX herd.eagle_elephant_ids_gin;
  END IF;
END $$;
