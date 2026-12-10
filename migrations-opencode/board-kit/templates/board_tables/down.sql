-- Undo board tables. The flat rows, the change log and queued work are derived data: the sources are untouched.
SET LOCAL lock_timeout = '5s';

DROP TABLE board.install_state;
DROP TABLE board.eagle_sync_queue;
DROP TABLE board.change_log_cleanup;
DROP TABLE board.change_log;
DROP TABLE board.eagle_row;
