-- Undo board trigger installation: drops the triggers of the expected list that exist. A trigger that is already
-- gone, or whose table is gone, is skipped: source tables that were replaced come without the board's triggers.

DO $$
DECLARE
  expected record;
  suffix   text;
BEGIN
  FOR expected IN SELECT * FROM board.expected_source_triggers() LOOP
    FOREACH suffix IN ARRAY ARRAY['after_insert', 'after_update', 'after_delete'] LOOP
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I.%I', expected.name_prefix || '_' || suffix,
                     expected.source_schema, expected.source_table);
    END LOOP;
  END LOOP;
END $$;

DROP FUNCTION board.create_missing_source_triggers();
DROP FUNCTION board.missing_source_triggers();
DROP FUNCTION board.expected_source_triggers();
