-- Undo board membership trigger functions. Fails while a source trigger still calls one: undo the triggers first.
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.on_eagle_score_change();
DROP FUNCTION board.on_eagle_policy_change();
DROP FUNCTION board.on_hornet_change();
DROP FUNCTION board.on_elephant_change();
DROP FUNCTION board.on_hawk_change();
DROP FUNCTION board.on_wolf_change();
