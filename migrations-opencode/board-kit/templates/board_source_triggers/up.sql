SET LOCAL lock_timeout = '5s';

-- The one list of source triggers the board needs: installed below, verified by board.trigger_problems.
CREATE OR REPLACE FUNCTION board.expected_source_triggers()
RETURNS TABLE (source_schema text, source_table text, name_prefix text, function_name text, argument text)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('{{eagle@schema}}', '{{eagle}}',        'board', 'on_eagle_change',                 NULL),
    ('{{moose@schema}}', '{{moose}}',        'board', 'on_moose_change',                 NULL),
    ('{{otter@schema}}', '{{otter}}',        'board', 'on_otter_change',                 NULL),
    ('{{badger@schema}}', '{{badger}}',       'board', 'on_badger_change',                NULL),
    ('{{fox@schema}}', '{{fox}}',          'board', 'on_fox_change',                   NULL),
    ('{{owl@schema}}', '{{owl}}',          'board', 'on_owl_or_boar_change',           '{{fox.owlId}}'),
    ('{{boar@schema}}', '{{boar}}',         'board', 'on_owl_or_boar_change',           '{{fox.boarId}}'),
    ('{{wolf@schema}}', '{{wolf}}',         'board', 'on_wolf_change',                  NULL),
    ('{{hawk@schema}}', '{{hawk}}',         'board', 'on_hawk_change',                  NULL),
    ('{{elephant@schema}}', '{{elephant}}',     'board', 'on_elephant_change',              NULL),
    ('{{hornet@schema}}',  '{{hornet}}',  'board', 'on_hornet_change',                NULL),
    ('{{eaglePolicy@schema}}', '{{eaglePolicy}}',  'board', 'on_eagle_policy_change',          NULL),
    ('{{eagleScore@schema}}', '{{eagleScore}}',   'board', 'on_eagle_score_change',           NULL),
--#if mooseEssence
    ('{{mooseEssence@schema}}', '{{mooseEssence}}', 'board', 'on_moose_essence_change',         NULL),
--#end
    ('{{preset@schema}}', '{{preset}}',       'board', 'on_preset_change',                NULL),
    ('{{wolf@schema}}', '{{wolf}}',         'board_name_change',          'on_wolf_or_hawk_name_change',    'wolf'),
    ('{{hawk@schema}}', '{{hawk}}',         'board_name_change',          'on_wolf_or_hawk_name_change',    'hawk'),
    ('{{wolf@schema}}', '{{wolf}}',         'board_filter_option_change', 'on_filter_option_source_change', 'wolf'),
    ('{{boar@schema}}', '{{boar}}',         'board_filter_option_change', 'on_filter_option_source_change', 'boar')
$$;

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

-- Puts every expected trigger on the table that now has the expected name. Safe to run again, and the way to put
-- the triggers back after source tables were dropped and recreated: a trigger goes with its table.
-- A trigger of the same name that calls something else belongs to the source system: it is not replaced.
CREATE OR REPLACE FUNCTION board.install_expected_source_triggers()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  foreign_triggers text;
BEGIN
  SELECT string_agg(format('%I.%I %I', expected.source_schema, expected.source_table, source_trigger.tgname), ', ')
    INTO foreign_triggers
    FROM board.expected_source_triggers() expected
    JOIN pg_trigger source_trigger
      ON source_trigger.tgrelid = format('%I.%I', expected.source_schema, expected.source_table)::regclass
     AND source_trigger.tgname IN (expected.name_prefix || '_after_insert', expected.name_prefix || '_after_update',
                                   expected.name_prefix || '_after_delete')
    JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
   WHERE NOT source_trigger.tgisinternal
     AND (trigger_function.pronamespace IS DISTINCT FROM to_regnamespace('board')
          OR trigger_function.proname IS DISTINCT FROM expected.function_name);
  IF foreign_triggers IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot install the board triggers: these names are taken by other triggers: %', foreign_triggers;
  END IF;

  PERFORM board.install_source_triggers(source_schema, source_table, 'board.' || function_name, argument, name_prefix)
     FROM board.expected_source_triggers();
END $$;

SELECT board.install_expected_source_triggers();
