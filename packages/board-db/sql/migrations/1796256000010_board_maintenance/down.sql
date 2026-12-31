-- Undo board maintenance: drops the cleanup function and the rebuilds.
DROP FUNCTION board.delete_expired_change_log_rows(integer, interval);
DROP FUNCTION board.rebuild_blocking_source_writes(integer, boolean);
DROP PROCEDURE board.rebuild(integer);
