-- Undo board tables. The flat rows, the change log and queued work are derived data: the sources are untouched.

DROP TABLE board.rebuild_request;
DROP TABLE board.eagle_sync_queue;
DROP TABLE board.change_log;
DROP TABLE board.eagle_row;
