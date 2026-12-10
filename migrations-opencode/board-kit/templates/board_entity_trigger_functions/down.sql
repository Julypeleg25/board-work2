-- Undo board entity trigger functions. Fails while a source trigger still calls one: undo the triggers first.
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.on_badger_change();
DROP FUNCTION board.on_owl_or_boar_change();
DROP FUNCTION board.on_fox_change();
DROP FUNCTION board.on_otter_change();
--#if mooseEssence
DROP FUNCTION board.on_moose_essence_change();
--#end
DROP FUNCTION board.on_moose_change();
DROP FUNCTION board.on_eagle_change();
