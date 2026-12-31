-- Puts the board's triggers on the source tables. From here on every source write keeps the flat rows current.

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

-- The triggers the list above asks for that are not on their table, or are there but do not fire always: three
-- statement triggers for each row of the list, after insert, after update and after delete. A table that does not
-- exist misses all of its triggers.
CREATE FUNCTION board.missing_source_triggers()
RETURNS TABLE (source_schema text, source_table text, trigger_name text, function_name text, argument text,
               trigger_event text, transition_tables text)
LANGUAGE sql STABLE AS $$
  SELECT expected.source_schema, expected.source_table, expected.name_prefix || '_' || events.suffix,
         expected.function_name, expected.argument, events.trigger_event, events.transition_tables
    FROM board.expected_source_triggers() expected
   CROSS JOIN (VALUES
           ('after_insert', 'AFTER INSERT', 'REFERENCING NEW TABLE AS new_rows'),
           ('after_update', 'AFTER UPDATE', 'REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows'),
           ('after_delete', 'AFTER DELETE', 'REFERENCING OLD TABLE AS old_rows')
         ) AS events(suffix, trigger_event, transition_tables)
   WHERE NOT EXISTS (
           SELECT 1 FROM pg_trigger source_trigger
            WHERE source_trigger.tgrelid = to_regclass(format('%I.%I', expected.source_schema, expected.source_table))
              AND source_trigger.tgname = expected.name_prefix || '_' || events.suffix
              AND source_trigger.tgenabled = 'A')
   ORDER BY expected.source_schema, expected.source_table, 3
$$;

-- Creates each missing trigger and returns how many it created. With every trigger in place it does nothing.
CREATE FUNCTION board.create_missing_source_triggers()
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  missing       record;
  created_count int := 0;
BEGIN
  FOR missing IN SELECT * FROM board.missing_source_triggers() LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER %I %s ON %I.%I %s FOR EACH STATEMENT EXECUTE FUNCTION board.%I(%s)',
                   missing.trigger_name, missing.trigger_event, missing.source_schema, missing.source_table,
                   missing.transition_tables, missing.function_name, coalesce(quote_literal(missing.argument), ''));
    EXECUTE format('ALTER TABLE %I.%I ENABLE ALWAYS TRIGGER %I',
                   missing.source_schema, missing.source_table, missing.trigger_name);
    created_count := created_count + 1;
  END LOOP;
  RETURN created_count;
END $$;

SELECT board.create_missing_source_triggers();

-- No source change before this moment reached the board, so every flat row is computed again. On the first install
-- the initial build serves this request; when this migration is applied again, after the source tables were
-- replaced, the database service serves it right after the migrations.
INSERT INTO board.rebuild_request (blocks_source_writes) VALUES (true);
