-- Undo board notification trigger functions. Fails while a source trigger still calls one: undo the triggers first.
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.on_filter_option_source_change();
DROP FUNCTION board.on_wolf_or_hawk_name_change();
DROP FUNCTION board.on_preset_change();
