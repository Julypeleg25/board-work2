-- Synthetic Herd database: migrations/0007-board-source-index.sql
-- The one index the board needs on a source table: a plain GIN index on herd.eagle("elephantIds").
-- Not built CONCURRENTLY: that cannot run in a transaction, and on a first install source writes already wait
-- for the initial build. Created on a database that is already live, it makes writes to herd.eagle wait.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  -- A fixed marker, not a file name to keep current: the uninstall drops the index only when it carries it.
  board_comment CONSTANT text := 'board install: 14-board-source-indexes.sql';
  existing      record;
  reusable      name;
BEGIN
  SELECT index_entry.indisvalid AND index_entry.indisready AS is_usable,
         obj_description(index_entry.indexrelid, 'pg_class') IS NOT DISTINCT FROM board_comment AS created_by_board,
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
      RAISE EXCEPTION 'herd.eagle_elephant_ids_gin already exists and was not created by the board: it is a source index';
    END IF;
    IF NOT existing.has_expected_definition THEN
      RAISE EXCEPTION 'herd.eagle_elephant_ids_gin carries the board comment but is not a plain GIN (jsonb_ops) index on '
                      'herd.eagle("elephantIds"); inspect index validity and ownership before retrying';
    END IF;
    RETURN;
  END IF;

  -- An equivalent index the source already has is used as it is: not renamed, not adopted, not dropped on uninstall.
  SELECT index_relation.relname INTO reusable
    FROM pg_index index_entry
    JOIN pg_class index_relation ON index_relation.oid = index_entry.indexrelid
    JOIN pg_am index_method ON index_method.oid = index_relation.relam
    JOIN pg_opclass operator_class ON operator_class.oid = index_entry.indclass[0]
   WHERE index_entry.indrelid = 'herd.eagle'::regclass AND index_entry.indisvalid AND index_entry.indisready
     AND NOT index_entry.indisunique AND index_entry.indnatts = 1
     AND index_entry.indexprs IS NULL AND index_entry.indpred IS NULL
     AND index_method.amname = 'gin' AND operator_class.opcname = 'jsonb_ops'
     AND index_entry.indkey[0] = (SELECT attnum FROM pg_attribute
                                   WHERE attrelid = index_entry.indrelid AND attname = 'elephantIds')
   ORDER BY index_relation.relname LIMIT 1;
  IF reusable IS NOT NULL THEN
    RAISE NOTICE 'board: the source index herd.% is used as it is', reusable;
    RETURN;
  END IF;

  CREATE INDEX eagle_elephant_ids_gin ON herd.eagle USING gin ("elephantIds");
  EXECUTE format('COMMENT ON INDEX herd.eagle_elephant_ids_gin IS %L', board_comment);
END $$;
