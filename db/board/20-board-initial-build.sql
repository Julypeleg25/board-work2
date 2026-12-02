-- Synthetic Herd database: 20-board-initial-build.sql
\set ON_ERROR_STOP on
SELECT EXISTS (SELECT 1 FROM pg_stat_activity
  WHERE application_name LIKE 'herd-board%' AND pid <> pg_backend_pid()) AS board_service_is_connected \gset
\if :board_service_is_connected
  DO $$ BEGIN RAISE EXCEPTION 'Refusing the initial build: stop the Herd service and its tools first'; END $$;
\endif
CALL board.rebuild();
TRUNCATE board.change_log, board.eagle_sync_queue;

CLUSTER board.eagle_row USING eagle_row_fox;
ANALYZE board.eagle_row;
SELECT * FROM board.health;
SELECT * FROM board.missing_and_leftover_rows();
