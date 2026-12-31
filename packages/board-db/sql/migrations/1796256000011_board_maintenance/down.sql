-- Undo board maintenance: drops the cleanup function, the restore and the rebuilds.
DROP FUNCTION board.delete_expired_change_log_rows(integer, interval);
DROP FUNCTION board.restore_on_source_tables(integer);
DROP FUNCTION board.rebuild_next_eagles(integer);
DROP FUNCTION board.rebuild_blocking_source_writes(integer, boolean);
DROP PROCEDURE board.rebuild(integer);
