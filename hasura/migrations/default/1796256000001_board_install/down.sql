-- Removes the board triggers from the source tables, then every board view, routine and table, then the schema:
-- the server-side form of db/board/99-board-uninstall.sql. Source tables and their data are not touched.
-- The board-owned source index is dropped by the board_source_index migration.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  statement text;
BEGIN
  FOREACH statement IN ARRAY ARRAY(
    SELECT format('DROP TRIGGER %I ON %s', source_trigger.tgname, source_trigger.tgrelid::regclass)
      FROM pg_trigger source_trigger
      JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
      JOIN pg_class source_table ON source_table.oid = source_trigger.tgrelid
     WHERE trigger_function.pronamespace = to_regnamespace('board')
       AND source_table.relnamespace <> to_regnamespace('board')
       AND NOT source_trigger.tgisinternal
     ORDER BY source_trigger.tgrelid::regclass::text, source_trigger.tgname)
    || ARRAY(
    SELECT format('DROP VIEW %s', board_view.oid::regclass)
      FROM pg_class board_view
     WHERE board_view.relnamespace = to_regnamespace('board') AND board_view.relkind = 'v'
     ORDER BY board_view.oid DESC)
    || ARRAY(
    SELECT format('DROP ROUTINE %s', board_routine.oid::regprocedure)
      FROM pg_proc board_routine
     WHERE board_routine.pronamespace = to_regnamespace('board'))
    || ARRAY(
    SELECT format('DROP TABLE %s', board_table.oid::regclass)
      FROM pg_class board_table
     WHERE board_table.relnamespace = to_regnamespace('board') AND board_table.relkind = 'r')
  LOOP
    EXECUTE statement;
  END LOOP;
END $$;

DROP SCHEMA IF EXISTS board;
