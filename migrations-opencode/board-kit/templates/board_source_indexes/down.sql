-- Undo board source indexes: drops the indexes the board created, recognized by name and comment.
-- An index of the source system is left alone.
SET LOCAL lock_timeout = '30s';

DO $$
DECLARE
  board_index regclass;
BEGIN
  FOR board_index IN
    SELECT index_relation.oid::regclass
      FROM board.required_source_indexes() required
      JOIN pg_namespace source_namespace ON source_namespace.nspname = required.source_schema
      JOIN pg_class index_relation
        ON index_relation.relnamespace = source_namespace.oid AND index_relation.relkind = 'i'
       AND index_relation.relname = left('board_' || required.source_table || '_' || required.source_column, 63)
     WHERE obj_description(index_relation.oid, 'pg_class') = 'board source index'
  LOOP
    EXECUTE format('DROP INDEX %s', board_index);
  END LOOP;
END $$;

DROP FUNCTION board.required_source_indexes();
