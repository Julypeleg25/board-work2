-- Synthetic Herd database: 20-board-initial-build.sql
-- A local tool: recomputes every flat row after the fixture was loaded into an installed board, in committed
-- batches and without locking the source tables. The build of a deployment is migration 0005 of eagles-db.
\set ON_ERROR_STOP on
SELECT EXISTS (SELECT 1 FROM pg_stat_activity
  WHERE application_name LIKE 'herd-board%' AND pid <> pg_backend_pid()) AS board_service_is_connected \gset
\if :board_service_is_connected
  DO $$ BEGIN RAISE EXCEPTION 'Refusing the initial build: stop the Herd service and its tools first'; END $$;
\endif
CALL board.rebuild();
-- Source writes may have queued eagles the rebuild had already passed: sync them, one committed batch at a time.
-- Rows that keep failing stay queued and fail the readiness check.
DO $$ BEGIN LOOP EXIT WHEN board.sync_queued_eagles() = 0; COMMIT; END LOOP; END $$;
TRUNCATE board.change_log;

ANALYZE board.eagle_row;
SELECT * FROM board.health;
SELECT * FROM board.missing_and_leftover_rows();
