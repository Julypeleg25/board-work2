-- Undo board trigger installation
SET LOCAL lock_timeout = '5s';

-- Drops exactly the triggers the board installed: the expected name, on the expected table, calling the expected
-- board function. A trigger of the same name that calls anything else is not the board's, and stops the rollback.
DO $$
DECLARE
  foreign_triggers text;
  board_trigger    record;
BEGIN
  SELECT string_agg(format('%I.%I %I', expected.source_schema, expected.source_table, source_trigger.tgname), ', ')
    INTO foreign_triggers
    FROM board.expected_source_triggers() expected
    JOIN pg_trigger source_trigger
      ON source_trigger.tgrelid = to_regclass(format('%I.%I', expected.source_schema, expected.source_table))
     AND source_trigger.tgname IN (expected.name_prefix || '_after_insert', expected.name_prefix || '_after_update',
                                   expected.name_prefix || '_after_delete')
    JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
   WHERE NOT source_trigger.tgisinternal
     AND (trigger_function.pronamespace IS DISTINCT FROM to_regnamespace('board')
          OR trigger_function.proname IS DISTINCT FROM expected.function_name);
  IF foreign_triggers IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot roll back the board triggers: these names belong to other triggers: %', foreign_triggers;
  END IF;

  FOR board_trigger IN
    SELECT source_trigger.tgname, source_trigger.tgrelid::regclass AS source_table
      FROM board.expected_source_triggers() expected
      JOIN pg_trigger source_trigger
        ON source_trigger.tgrelid = to_regclass(format('%I.%I', expected.source_schema, expected.source_table))
       AND source_trigger.tgname IN (expected.name_prefix || '_after_insert', expected.name_prefix || '_after_update',
                                     expected.name_prefix || '_after_delete')
     WHERE NOT source_trigger.tgisinternal
     ORDER BY 2, 1
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', board_trigger.tgname, board_trigger.source_table);
  END LOOP;
END $$;

DROP FUNCTION board.install_expected_source_triggers();
DROP FUNCTION board.install_source_triggers(text, text, text, text, text);
DROP FUNCTION board.expected_source_triggers();
