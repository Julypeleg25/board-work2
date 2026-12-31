-- Undo board row sync: drops the functions that compute and write the flat rows.
DROP FUNCTION board.sync_eagle_rows(text[]);
DROP FUNCTION board.write_eagle_rows(text[], boolean);
DROP FUNCTION board.changed_fields(board.eagle_row, board.eagle_row);
DROP FUNCTION board.eagle_lock_key(text);
DROP FUNCTION board.selection_keys(text, text, text, text, text[], text[], text[], text);
