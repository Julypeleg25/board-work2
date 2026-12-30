-- Undo board indexes: drops the indexes of the change log and of the sync queue.
SET LOCAL lock_timeout = '30s';

DROP INDEX board.eagle_sync_queue_eagle;
DROP INDEX board.change_log_changed_at;
DROP INDEX board.change_log_transaction_id;
