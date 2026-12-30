-- Puts the board's triggers on the source tables. From here on every source write keeps the flat rows current.
SET LOCAL lock_timeout = '30s';

-- The one list of source triggers the board needs: installed below, and read by the rollback.
CREATE FUNCTION board.expected_source_triggers()
RETURNS TABLE (source_schema text, source_table text, name_prefix text, function_name text, argument text)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('herd', 'eagle',        'board', 'on_eagle_change',                 NULL),
    ('herd', 'moose',        'board', 'on_moose_change',                 NULL),
    ('herd', 'otter',        'board', 'on_otter_change',                 NULL),
    ('herd', 'badger',       'board', 'on_badger_change',                NULL),
    ('herd', 'fox',          'board', 'on_fox_change',                   NULL),
    ('herd', 'owl',          'board', 'on_owl_or_boar_change',           'owlId'),
    ('herd', 'boar',         'board', 'on_owl_or_boar_change',           'boarId'),
    ('herd', 'wolf',         'board', 'on_wolf_change',                  NULL),
    ('herd', 'hawk',         'board', 'on_hawk_change',                  NULL),
    ('herd', 'elephant',     'board', 'on_elephant_change',              NULL),
    ('zoo',  'hornet_main',  'board', 'on_hornet_change',                NULL),
    ('herd', 'eaglePolicy',  'board', 'on_eagle_policy_change',          NULL),
    ('herd', 'eagleScore',   'board', 'on_eagle_score_change',           NULL),
    ('herd', 'mooseEssence', 'board', 'on_moose_essence_change',         NULL),
    ('herd', 'preset',       'board', 'on_preset_change',                NULL),
    ('herd', 'wolf',         'board_name_change',          'on_wolf_or_hawk_name_change',    'wolf'),
    ('herd', 'hawk',         'board_name_change',          'on_wolf_or_hawk_name_change',    'hawk'),
    ('herd', 'wolf',         'board_filter_option_change', 'on_filter_option_source_change', 'wolf'),
    ('herd', 'boar',         'board_filter_option_change', 'on_filter_option_source_change', 'boar')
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
