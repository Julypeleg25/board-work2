-- Undo board source trigger functions
SET LOCAL lock_timeout = '5s';

DROP FUNCTION board.on_filter_option_source_change();
DROP FUNCTION board.on_wolf_or_hawk_name_change();
DROP FUNCTION board.on_preset_change();
DROP FUNCTION board.on_eagle_policy_or_score_change();
DROP FUNCTION board.on_hornet_change();
DROP FUNCTION board.on_moose_essence_change();
DROP FUNCTION board.on_elephant_change();
DROP FUNCTION board.on_hawk_change();
DROP FUNCTION board.on_wolf_change();
DROP FUNCTION board.on_owl_or_boar_change();
DROP FUNCTION board.on_fox_change();
DROP FUNCTION board.on_badger_change();
DROP FUNCTION board.on_otter_change();
DROP FUNCTION board.on_moose_change();
DROP FUNCTION board.on_eagle_change();
DROP FUNCTION board.eagle_ids_by_badger_ref(text[]);
DROP FUNCTION board.eagle_ids_by_json_member(text,text[]);
DROP FUNCTION board.eagle_ids_by_column(text,text[]);
