-- Undo board sync queue
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.sync_queued_eagles(integer);
DROP FUNCTION board.sync_queue_rows(bigint[],text[]);
DROP FUNCTION board.log_entity_data_changes(text[]);
DROP FUNCTION board.sync_or_queue_eagles(text[]);
DROP FUNCTION board.queue_eagles(text[]);
DROP FUNCTION board.inline_limit();
