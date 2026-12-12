-- Undo board health
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.missing_and_leftover_rows();
DROP VIEW board.health;
DROP FUNCTION board.source_eagle_count();
DROP VIEW board.index_problems;
DROP VIEW board.trigger_problems;
DROP VIEW board.trigger_status;
