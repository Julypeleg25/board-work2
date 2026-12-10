-- Undo board initial build: back to installed and empty. The source triggers keep working, so rows for eagles that
-- change afterwards reappear until the triggers are rolled back too.
SET LOCAL lock_timeout = '5s';

TRUNCATE board.eagle_row;
-- A service that is still polling drops every result it holds, through its path for unread change-log rows.
UPDATE board.change_log_cleanup
   SET highest_deleted_transaction_id = greatest(highest_deleted_transaction_id, pg_current_xact_id()::text::bigint);
