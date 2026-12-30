-- Undo board trigger installation: drops the triggers of the expected list.
SET LOCAL lock_timeout = '30s';

DO $$
DECLARE
  expected record;
  suffix   text;
BEGIN
  FOR expected IN SELECT * FROM board.expected_source_triggers() LOOP
    FOREACH suffix IN ARRAY ARRAY['after_insert', 'after_update', 'after_delete'] LOOP
      EXECUTE format('DROP TRIGGER %I ON %I.%I', expected.name_prefix || '_' || suffix,
                     expected.source_schema, expected.source_table);
    END LOOP;
  END LOOP;
END $$;

DROP FUNCTION board.expected_source_triggers();
