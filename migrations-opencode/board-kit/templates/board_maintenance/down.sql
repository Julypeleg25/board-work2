-- Undo board maintenance
DROP FUNCTION board.delete_expired_change_log_rows(integer, interval);
DROP PROCEDURE board.rebuild(integer);
