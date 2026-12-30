-- Indexes on the tables that are written from the moment the triggers exist. The indexes on board.eagle_row are
-- created after the initial build has filled it: see migration board_finish_build.
CREATE INDEX change_log_transaction_id      ON board.change_log (transaction_id);
CREATE INDEX change_log_changed_at ON board.change_log (changed_at, sequence);
-- Lets one sync cover every queued row of the eagles it takes.
CREATE INDEX eagle_sync_queue_eagle ON board.eagle_sync_queue (eagle_id);
