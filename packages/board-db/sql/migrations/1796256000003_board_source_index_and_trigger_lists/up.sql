-- The two lists of what the board needs on the source tables: the indexes and the triggers. They are in a migration
-- of their own because the two migrations that create the indexes and the triggers are applied again after the
-- source tables are replaced, and must then create what the lists hold at that time. A later migration changes a
-- list by replacing its function.

-- Every lookup the board makes in a source table, and the index that serves it. The migration
-- board_source_indexes creates the ones that no index serves. Without one of them a trigger or
-- the build scans a whole table for every row it handles.

CREATE FUNCTION board.required_source_indexes()
RETURNS TABLE (source_schema text, source_table text, source_column text, index_method text, operator_class text)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    -- Columns the triggers look up to find the eagles a changed source row belongs to.
    ('herd', 'eagle',        'featherCode',   'btree', NULL),
    ('herd', 'eagle',        'mooseId',       'btree', NULL),
    ('herd', 'eagle',        'foxId',         'btree', NULL),
    ('herd', 'eagle',        'otterId',       'btree', NULL),
    ('herd', 'eagle',        'hornetIds',     'gin',   'jsonb_ops'),
    ('herd', 'eagle',        'elephantIds',   'gin',   'jsonb_ops'),
    ('herd', 'eagle',        'attackableIds', 'gin',   NULL),
    ('herd', 'wolf',         'preyIds',       'gin',   NULL),
    ('herd', 'wolf',         'hawkIds',       'gin',   NULL),
    ('herd', 'elephant',     'eagleIds',      'gin',   NULL),
    ('herd', 'fox',          'denId',         'btree', NULL),
    ('herd', 'fox',          'owlId',         'btree', NULL),
    ('herd', 'fox',          'boarId',        'btree', NULL),
    ('herd', 'moose',        'essenceId',     'btree', NULL),
    ('herd', 'badger',       'ref',           'btree', NULL),
    ('herd', 'eaglePolicy',  'eagleId',       'btree', NULL),
    ('herd', 'eagleScore',   'eagleId',       'btree', NULL)
$$;

-- The one list of source triggers the board needs. The migration board_source_triggers creates three triggers for
-- each row, and its rollback drops them. The functions they call are created by the migrations between.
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
