-- Undo board trigger installation
SET LOCAL lock_timeout = '5s';

-- Refuse to remove a same-name trigger that does not call the expected Board function.
DO $guard$
DECLARE
  conflicting_triggers text;
BEGIN
  WITH expected(source_schema, source_table, name_prefix, function_name) AS (VALUES
      ('herd', 'eagle', 'board', 'on_eagle_change'),
      ('herd', 'moose', 'board', 'on_moose_change'),
      ('herd', 'otter', 'board', 'on_otter_change'),
      ('herd', 'badger', 'board', 'on_badger_change'),
      ('herd', 'fox', 'board', 'on_fox_change'),
      ('herd', 'owl', 'board', 'on_owl_or_boar_change'),
      ('herd', 'boar', 'board', 'on_owl_or_boar_change'),
      ('herd', 'wolf', 'board', 'on_wolf_change'),
      ('herd', 'hawk', 'board', 'on_hawk_change'),
      ('herd', 'elephant', 'board', 'on_elephant_change'),
      ('zoo', 'hornet_main', 'board', 'on_hornet_change'),
      ('herd', 'eaglePolicy', 'board', 'on_eagle_policy_or_score_change'),
      ('herd', 'eagleScore', 'board', 'on_eagle_policy_or_score_change'),
      ('herd', 'mooseEssence', 'board', 'on_moose_essence_change'),
      ('herd', 'preset', 'board', 'on_preset_change'),
      ('herd', 'wolf', 'board_name_change', 'on_wolf_or_hawk_name_change'),
      ('herd', 'hawk', 'board_name_change', 'on_wolf_or_hawk_name_change'),
      ('herd', 'wolf', 'board_filter_option_change', 'on_filter_option_source_change'),
      ('herd', 'boar', 'board_filter_option_change', 'on_filter_option_source_change')
  )
  SELECT string_agg(format('%I.%I %I', source_schema, source_table, trigger_row.tgname), ', ')
    INTO conflicting_triggers
    FROM expected
    JOIN pg_trigger trigger_row
      ON trigger_row.tgrelid = format('%I.%I', source_schema, source_table)::regclass
     AND trigger_row.tgname IN (name_prefix || '_after_insert', name_prefix || '_after_update', name_prefix || '_after_delete')
   JOIN pg_proc trigger_function ON trigger_function.oid = trigger_row.tgfoid
   WHERE NOT trigger_row.tgisinternal
     AND (trigger_function.pronamespace IS DISTINCT FROM to_regnamespace('board')
          OR trigger_function.proname IS DISTINCT FROM function_name);
  IF conflicting_triggers IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot roll back Board; unexpected trigger ownership: %', conflicting_triggers;
  END IF;
END
$guard$;

DROP TRIGGER IF EXISTS board_filter_option_change_after_delete ON herd."boar";
DROP TRIGGER IF EXISTS board_filter_option_change_after_update ON herd."boar";
DROP TRIGGER IF EXISTS board_filter_option_change_after_insert ON herd."boar";
DROP TRIGGER IF EXISTS board_filter_option_change_after_delete ON herd."wolf";
DROP TRIGGER IF EXISTS board_filter_option_change_after_update ON herd."wolf";
DROP TRIGGER IF EXISTS board_filter_option_change_after_insert ON herd."wolf";
DROP TRIGGER IF EXISTS board_name_change_after_delete ON herd."hawk";
DROP TRIGGER IF EXISTS board_name_change_after_update ON herd."hawk";
DROP TRIGGER IF EXISTS board_name_change_after_insert ON herd."hawk";
DROP TRIGGER IF EXISTS board_name_change_after_delete ON herd."wolf";
DROP TRIGGER IF EXISTS board_name_change_after_update ON herd."wolf";
DROP TRIGGER IF EXISTS board_name_change_after_insert ON herd."wolf";
DROP TRIGGER IF EXISTS board_after_delete ON herd."preset";
DROP TRIGGER IF EXISTS board_after_update ON herd."preset";
DROP TRIGGER IF EXISTS board_after_insert ON herd."preset";
DROP TRIGGER IF EXISTS board_after_delete ON herd."mooseEssence";
DROP TRIGGER IF EXISTS board_after_update ON herd."mooseEssence";
DROP TRIGGER IF EXISTS board_after_insert ON herd."mooseEssence";
DROP TRIGGER IF EXISTS board_after_delete ON herd."eagleScore";
DROP TRIGGER IF EXISTS board_after_update ON herd."eagleScore";
DROP TRIGGER IF EXISTS board_after_insert ON herd."eagleScore";
DROP TRIGGER IF EXISTS board_after_delete ON herd."eaglePolicy";
DROP TRIGGER IF EXISTS board_after_update ON herd."eaglePolicy";
DROP TRIGGER IF EXISTS board_after_insert ON herd."eaglePolicy";
DROP TRIGGER IF EXISTS board_after_delete ON zoo."hornet_main";
DROP TRIGGER IF EXISTS board_after_update ON zoo."hornet_main";
DROP TRIGGER IF EXISTS board_after_insert ON zoo."hornet_main";
DROP TRIGGER IF EXISTS board_after_delete ON herd."elephant";
DROP TRIGGER IF EXISTS board_after_update ON herd."elephant";
DROP TRIGGER IF EXISTS board_after_insert ON herd."elephant";
DROP TRIGGER IF EXISTS board_after_delete ON herd."hawk";
DROP TRIGGER IF EXISTS board_after_update ON herd."hawk";
DROP TRIGGER IF EXISTS board_after_insert ON herd."hawk";
DROP TRIGGER IF EXISTS board_after_delete ON herd."wolf";
DROP TRIGGER IF EXISTS board_after_update ON herd."wolf";
DROP TRIGGER IF EXISTS board_after_insert ON herd."wolf";
DROP TRIGGER IF EXISTS board_after_delete ON herd."boar";
DROP TRIGGER IF EXISTS board_after_update ON herd."boar";
DROP TRIGGER IF EXISTS board_after_insert ON herd."boar";
DROP TRIGGER IF EXISTS board_after_delete ON herd."owl";
DROP TRIGGER IF EXISTS board_after_update ON herd."owl";
DROP TRIGGER IF EXISTS board_after_insert ON herd."owl";
DROP TRIGGER IF EXISTS board_after_delete ON herd."fox";
DROP TRIGGER IF EXISTS board_after_update ON herd."fox";
DROP TRIGGER IF EXISTS board_after_insert ON herd."fox";
DROP TRIGGER IF EXISTS board_after_delete ON herd."badger";
DROP TRIGGER IF EXISTS board_after_update ON herd."badger";
DROP TRIGGER IF EXISTS board_after_insert ON herd."badger";
DROP TRIGGER IF EXISTS board_after_delete ON herd."otter";
DROP TRIGGER IF EXISTS board_after_update ON herd."otter";
DROP TRIGGER IF EXISTS board_after_insert ON herd."otter";
DROP TRIGGER IF EXISTS board_after_delete ON herd."moose";
DROP TRIGGER IF EXISTS board_after_update ON herd."moose";
DROP TRIGGER IF EXISTS board_after_insert ON herd."moose";
DROP TRIGGER IF EXISTS board_after_delete ON herd."eagle";
DROP TRIGGER IF EXISTS board_after_update ON herd."eagle";
DROP TRIGGER IF EXISTS board_after_insert ON herd."eagle";
DROP FUNCTION board.install_source_triggers(text,text,text,text,text);
