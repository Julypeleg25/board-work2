-- Undo board sync queue. Queued rows stay in board.eagle_sync_queue.
DROP FUNCTION board.sync_queued_eagles(integer);
DROP FUNCTION board.sync_queued_eagle_or_defer(bigint[], text);
DROP FUNCTION board.defer_queue_rows(bigint[]);
DROP FUNCTION board.sync_queue_rows(bigint[], text[]);
DROP FUNCTION board.log_entity_data_changes(text[]);
DROP FUNCTION board.sync_or_queue_eagles(text[]);
DROP FUNCTION board.queue_eagles(text[], text);
DROP FUNCTION board.inline_limit();
