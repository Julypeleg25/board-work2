-- Removes the first Board port, if this database has it. Does nothing on a database that never had a Board.
-- The first port used the same schema name with different tables and functions, so the migrations that follow
-- cannot be applied on top of it: CREATE TABLE IF NOT EXISTS would silently keep its tables.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  outside_dependents text;
  old_trigger        record;
BEGIN
  IF to_regnamespace('board') IS NULL THEN
    RETURN;
  END IF;
  -- board.install_state exists only in this version of the Board.
  IF to_regclass('board.install_state') IS NOT NULL THEN
    RAISE EXCEPTION 'this version of the Board is already installed: roll it back with its own down migrations';
  END IF;

  -- Dropping the schema must not take anything outside it along.
  SELECT string_agg(DISTINCT dependent.oid::regclass::text, ', ') INTO outside_dependents
    FROM pg_depend dependency
    JOIN pg_rewrite view_rule ON view_rule.oid = dependency.objid AND dependency.classid = 'pg_rewrite'::regclass
    JOIN pg_class dependent ON dependent.oid = view_rule.ev_class
    JOIN pg_class board_relation ON board_relation.oid = dependency.refobjid AND dependency.refclassid = 'pg_class'::regclass
   WHERE board_relation.relnamespace = to_regnamespace('board')
     AND dependent.relnamespace <> to_regnamespace('board');
  IF outside_dependents IS NOT NULL THEN
    RAISE EXCEPTION 'these views outside the board schema read it and would be dropped with it: %', outside_dependents;
  END IF;

  -- Every trigger that calls a function of the board schema, on whatever table it is.
  FOR old_trigger IN
    SELECT source_trigger.tgname, source_trigger.tgrelid::regclass AS source_table
      FROM pg_trigger source_trigger
      JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
     WHERE NOT source_trigger.tgisinternal
       AND trigger_function.pronamespace = to_regnamespace('board')
     ORDER BY 2, 1
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', old_trigger.tgname, old_trigger.source_table);
  END LOOP;

  -- Indexes the first port created on source tables stay: they are in the source schemas, and the Board reuses them.
  DROP SCHEMA board CASCADE;
END $$;
