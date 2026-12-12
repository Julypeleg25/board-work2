-- Undo board source lookups.
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.eagle_ids_by_badger_ref(text[]);
DROP FUNCTION board.eagle_ids_by_json_member(text, text[]);
DROP FUNCTION board.eagle_ids_by_column(text, text[]);
