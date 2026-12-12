-- board source indexes

-- Board-owned GIN index on herd.eagle("elephantIds"): the server-side form of db/board/14-board-source-indexes.sql.
-- Hasura applies a migration inside a transaction, where CREATE INDEX CONCURRENTLY is not allowed, so this builds
-- the index non-concurrently and blocks writes to herd.eagle for the duration of the build. To avoid that, run
-- db/board/14-board-source-indexes.sql through psql first: this migration then finds the index and does nothing.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  existing record;
BEGIN
  -- An equivalent source-owned index is reused under its own name, as the local installer does.
  IF EXISTS (
    SELECT FROM pg_index index_entry
      JOIN pg_class index_relation ON index_relation.oid = index_entry.indexrelid
      JOIN pg_am index_method ON index_method.oid = index_relation.relam
      JOIN pg_opclass operator_class ON operator_class.oid = index_entry.indclass[0]
     WHERE index_entry.indrelid = 'herd.eagle'::regclass AND index_entry.indisvalid AND index_entry.indisready
       AND NOT index_entry.indisunique AND index_entry.indnatts = 1
       AND index_entry.indexprs IS NULL AND index_entry.indpred IS NULL
       AND index_method.amname = 'gin' AND operator_class.opcname = 'jsonb_ops'
       AND index_entry.indkey[0] = (SELECT attnum FROM pg_attribute
                                     WHERE attrelid = 'herd.eagle'::regclass AND attname = 'elephantIds')
       AND obj_description(index_relation.oid, 'pg_class') IS DISTINCT FROM 'board install: 14-board-source-indexes.sql'
  ) THEN
    RETURN;
  END IF;

  SELECT index_entry.indisvalid AND index_entry.indisready AS is_usable,
         obj_description(index_entry.indexrelid, 'pg_class') IS NOT DISTINCT FROM 'board install: 14-board-source-indexes.sql'
           AS created_by_board,
         index_entry.indrelid = 'herd.eagle'::regclass
           AND index_method.amname = 'gin' AND operator_class.opcname = 'jsonb_ops'
           AND index_entry.indnatts = 1 AND index_entry.indexprs IS NULL AND index_entry.indpred IS NULL
           AND index_entry.indkey[0] = (SELECT attnum FROM pg_attribute
                                         WHERE attrelid = 'herd.eagle'::regclass AND attname = 'elephantIds')
           AS has_expected_definition
    INTO existing
    FROM pg_index index_entry
    JOIN pg_class index_relation ON index_relation.oid = index_entry.indexrelid
    JOIN pg_am index_method ON index_method.oid = index_relation.relam
    JOIN pg_opclass operator_class ON operator_class.oid = index_entry.indclass[0]
   WHERE index_entry.indexrelid = to_regclass('herd.eagle_elephant_ids_gin');
  IF FOUND THEN
    IF NOT existing.is_usable THEN
      RAISE EXCEPTION 'herd.eagle_elephant_ids_gin is INVALID (failed concurrent build); inspect index validity and ownership before retrying';
    END IF;
    IF NOT existing.created_by_board THEN
      RAISE EXCEPTION 'herd.eagle_elephant_ids_gin already exists and was not created by the board install: it is a source index';
    END IF;
    IF NOT existing.has_expected_definition THEN
      RAISE EXCEPTION 'herd.eagle_elephant_ids_gin carries the board comment but is not a plain GIN (jsonb_ops) index on '
                      'herd.eagle("elephantIds"); inspect index validity and ownership before retrying';
    END IF;
    RETURN;
  END IF;

  CREATE INDEX eagle_elephant_ids_gin ON herd.eagle USING gin ("elephantIds");
  COMMENT ON INDEX herd.eagle_elephant_ids_gin IS 'board install: 14-board-source-indexes.sql';
END $$;
