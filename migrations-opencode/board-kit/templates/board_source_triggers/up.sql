-- Puts the board's triggers on the source tables. From here on every source write keeps the flat rows current.
SET LOCAL lock_timeout = '30s';

-- The one list of source triggers the board needs: installed below, and read by the rollback.
CREATE FUNCTION board.expected_source_triggers()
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

-- Three statement triggers per row of the list: after insert, after update and after delete.
DO $$
DECLARE
  expected      record;
  trigger_event record;
  trigger_name  text;
BEGIN
  FOR expected IN SELECT * FROM board.expected_source_triggers() LOOP
    FOR trigger_event IN SELECT * FROM (VALUES
        ('after_insert', 'AFTER INSERT', 'REFERENCING NEW TABLE AS new_rows'),
        ('after_update', 'AFTER UPDATE', 'REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows'),
        ('after_delete', 'AFTER DELETE', 'REFERENCING OLD TABLE AS old_rows')
      ) AS events(suffix, event, transition_tables)
    LOOP
      trigger_name := expected.name_prefix || '_' || trigger_event.suffix;
      EXECUTE format('CREATE TRIGGER %I %s ON %I.%I %s FOR EACH STATEMENT EXECUTE FUNCTION board.%I(%s)',
                     trigger_name, trigger_event.event, expected.source_schema, expected.source_table,
                     trigger_event.transition_tables, expected.function_name,
                     coalesce(quote_literal(expected.argument), ''));
      EXECUTE format('ALTER TABLE %I.%I ENABLE ALWAYS TRIGGER %I',
                     expected.source_schema, expected.source_table, trigger_name);
    END LOOP;
  END LOOP;
END $$;
