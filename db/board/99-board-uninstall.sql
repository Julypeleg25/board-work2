-- Synthetic Herd database: 99-board-uninstall.sql
SET lock_timeout = '5s';

SELECT format('DROP TRIGGER %I ON %s', source_trigger.tgname, source_trigger.tgrelid::regclass)
FROM pg_trigger source_trigger
JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
JOIN pg_class source_table ON source_table.oid = source_trigger.tgrelid
WHERE trigger_function.pronamespace = to_regnamespace('board')
  AND source_table.relnamespace <> to_regnamespace('board')
  AND NOT source_trigger.tgisinternal
ORDER BY source_trigger.tgrelid::regclass::text, source_trigger.tgname
\gexec

SELECT 'DROP INDEX CONCURRENTLY IF EXISTS herd.eagle_elephant_ids_gin'
WHERE obj_description(to_regclass('herd.eagle_elephant_ids_gin'), 'pg_class')
  = 'board install: 14-board-source-indexes.sql'
\gexec

SELECT format('DROP VIEW %s', board_view.oid::regclass)
FROM pg_class board_view
WHERE board_view.relnamespace = to_regnamespace('board') AND board_view.relkind = 'v'
ORDER BY board_view.oid DESC
\gexec

SELECT format('DROP ROUTINE %s', board_routine.oid::regprocedure)
FROM pg_proc board_routine
WHERE board_routine.pronamespace = to_regnamespace('board')
\gexec

SELECT format('DROP TABLE %s', board_table.oid::regclass)
FROM pg_class board_table
WHERE board_table.relnamespace = to_regnamespace('board') AND board_table.relkind = 'r'
\gexec

DROP SCHEMA IF EXISTS board;

RESET lock_timeout;
