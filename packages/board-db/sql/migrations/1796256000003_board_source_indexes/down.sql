-- Undo board source indexes: drops the indexes the board created on the source tables of the list, recognized by
-- their comment. Every other index is left alone, also one that came with a replaced source table as a copy of a
-- board index: the copy belongs to that table.

DO $$
DECLARE
  board_index regclass;
BEGIN
  FOR board_index IN
    SELECT index_entry.indexrelid::regclass
      FROM (SELECT DISTINCT source_schema, source_table FROM board.required_source_indexes()) required
      JOIN pg_index index_entry
        ON index_entry.indrelid = to_regclass(format('%I.%I', required.source_schema, required.source_table))
     WHERE obj_description(index_entry.indexrelid, 'pg_class') = 'board source index'
  LOOP
    EXECUTE format('DROP INDEX %s', board_index);
  END LOOP;
END $$;

DROP FUNCTION board.create_missing_source_indexes();
DROP FUNCTION board.missing_source_indexes();
DROP FUNCTION board.required_source_indexes();
