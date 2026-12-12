-- board trigger installation
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION board.install_source_triggers(
  source_schema text, source_table_name text, trigger_function_name text, trigger_argument text DEFAULT NULL,
  trigger_name_prefix text DEFAULT 'board')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  argument text := coalesce(quote_literal(trigger_argument), '');
  trigger_event record;
BEGIN
  FOR trigger_event IN SELECT * FROM (VALUES
      ('after_insert', 'AFTER INSERT', 'REFERENCING NEW TABLE AS new_rows'),
      ('after_update', 'AFTER UPDATE', 'REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows'),
      ('after_delete', 'AFTER DELETE', 'REFERENCING OLD TABLE AS old_rows')
    ) AS events(suffix, event, transition_tables)
  LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER %I %s ON %I.%I %s FOR EACH STATEMENT EXECUTE FUNCTION %s(%s)',
                   trigger_name_prefix || '_' || trigger_event.suffix, trigger_event.event, source_schema, source_table_name,
                   trigger_event.transition_tables, trigger_function_name, argument);
    EXECUTE format('ALTER TABLE %I.%I ENABLE ALWAYS TRIGGER %I',
                   source_schema, source_table_name, trigger_name_prefix || '_' || trigger_event.suffix);
  END LOOP;
END $$;

-- Refuse to replace any existing trigger during a fresh installation.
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
   WHERE NOT trigger_row.tgisinternal;
  IF conflicting_triggers IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot install Board; trigger names already exist: %', conflicting_triggers;
  END IF;
END
$guard$;

SELECT board.install_source_triggers('herd', 'eagle',        'board.on_eagle_change');
SELECT board.install_source_triggers('herd', 'moose',        'board.on_moose_change');
SELECT board.install_source_triggers('herd', 'otter',        'board.on_otter_change');
SELECT board.install_source_triggers('herd', 'badger',       'board.on_badger_change');
SELECT board.install_source_triggers('herd', 'fox',          'board.on_fox_change');
SELECT board.install_source_triggers('herd', 'owl',          'board.on_owl_or_boar_change', 'owlId');
SELECT board.install_source_triggers('herd', 'boar',         'board.on_owl_or_boar_change', 'boarId');
SELECT board.install_source_triggers('herd', 'wolf',         'board.on_wolf_change');
SELECT board.install_source_triggers('herd', 'hawk',         'board.on_hawk_change');
SELECT board.install_source_triggers('herd', 'elephant',     'board.on_elephant_change');
SELECT board.install_source_triggers('zoo',  'hornet_main',  'board.on_hornet_change');
SELECT board.install_source_triggers('herd', 'eaglePolicy',  'board.on_eagle_policy_or_score_change');
SELECT board.install_source_triggers('herd', 'eagleScore',   'board.on_eagle_policy_or_score_change');
SELECT board.install_source_triggers('herd', 'mooseEssence', 'board.on_moose_essence_change');
SELECT board.install_source_triggers('herd', 'preset',       'board.on_preset_change');

SELECT board.install_source_triggers('herd', 'wolf', 'board.on_wolf_or_hawk_name_change', trigger_name_prefix => 'board_name_change');
SELECT board.install_source_triggers('herd', 'hawk', 'board.on_wolf_or_hawk_name_change', trigger_name_prefix => 'board_name_change');

SELECT board.install_source_triggers('herd', 'wolf', 'board.on_filter_option_source_change', trigger_name_prefix => 'board_filter_option_change');
SELECT board.install_source_triggers('herd', 'boar', 'board.on_filter_option_source_change', trigger_name_prefix => 'board_filter_option_change');
