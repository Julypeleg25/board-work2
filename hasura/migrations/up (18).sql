-- Undo board maintenance
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.delete_expired_change_log_rows(integer,interval);
DROP PROCEDURE board.count_stale_rows(bigint,integer);
DROP PROCEDURE board.rebuild(integer);
