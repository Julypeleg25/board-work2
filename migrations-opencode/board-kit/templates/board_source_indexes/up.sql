-- board source indexes
-- Every lookup the board makes in a source table, and the index that serves it. Without one of them a trigger or
-- the build scans a whole table for every row it handles.
SET LOCAL lock_timeout = '30s';

CREATE FUNCTION board.required_source_indexes()
RETURNS TABLE (source_schema text, source_table text, source_column text, index_method text, operator_class text)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    -- Columns the triggers look up to find the eagles a changed source row belongs to.
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.featherCode}}',   'btree', NULL),
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.mooseId}}',       'btree', NULL),
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.foxId}}',         'btree', NULL),
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.otterId}}',       'btree', NULL),
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.hornetIds}}',     'gin',   'jsonb_ops'),
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.elephantIds}}',   'gin',   'jsonb_ops'),
    ('{{eagle@schema}}', '{{eagle}}',        '{{eagle.attackableIds}}', 'gin',   NULL),
    ('{{wolf@schema}}', '{{wolf}}',         '{{wolf.preyIds}}',       'gin',   NULL),
    ('{{wolf@schema}}', '{{wolf}}',         '{{wolf.hawkIds}}',       'gin',   NULL),
    ('{{elephant@schema}}', '{{elephant}}',     '{{elephant.eagleIds}}',      'gin',   NULL),
    ('{{fox@schema}}', '{{fox}}',          '{{fox.denId}}',         'btree', NULL),
    ('{{fox@schema}}', '{{fox}}',          '{{fox.owlId}}',         'btree', NULL),
    ('{{fox@schema}}', '{{fox}}',          '{{fox.boarId}}',        'btree', NULL),
--#if mooseEssence
    ('{{moose@schema}}', '{{moose}}',        '{{moose.essenceId}}',     'btree', NULL),
--#end
    ('{{badger@schema}}', '{{badger}}',       '{{badger.ref}}',           'btree', NULL),
    ('{{eaglePolicy@schema}}', '{{eaglePolicy}}',  '{{eaglePolicy.eagleId}}',       'btree', NULL),
    ('{{eagleScore@schema}}', '{{eagleScore}}',   '{{eagleScore.eagleId}}',       'btree', NULL)
$$;

-- Creates an index for each lookup that no index serves yet. A lookup is served by any valid, unconditional index
-- that leads with the column, whatever its name and owner. A new index is named board_<table>_<column> and gets a
-- comment that marks it as the board's: the rollback drops only those. Hasura applies a migration inside a
-- transaction, where CREATE INDEX CONCURRENTLY is not allowed, so writes to a table wait while its index is built.
DO $$
DECLARE
  missing    record;
  index_name text;
BEGIN
  FOR missing IN
    SELECT required.source_schema, required.source_table, required.source_column, required.index_method
      FROM board.required_source_indexes() required
      JOIN pg_namespace source_namespace ON source_namespace.nspname = required.source_schema
      JOIN pg_class source_relation
        ON source_relation.relnamespace = source_namespace.oid AND source_relation.relname = required.source_table
      JOIN pg_attribute source_column
        ON source_column.attrelid = source_relation.oid AND source_column.attname = required.source_column
       AND NOT source_column.attisdropped
     WHERE NOT EXISTS (
             SELECT 1 FROM pg_index index_entry
               JOIN pg_class index_relation ON index_relation.oid = index_entry.indexrelid
               JOIN pg_am index_access_method ON index_access_method.oid = index_relation.relam
               JOIN pg_opclass index_operator_class ON index_operator_class.oid = index_entry.indclass[0]
              WHERE index_entry.indrelid = source_relation.oid AND index_entry.indisvalid AND index_entry.indisready
                AND index_entry.indpred IS NULL AND index_entry.indkey[0] = source_column.attnum
                AND index_access_method.amname = required.index_method
                AND (required.operator_class IS NULL OR index_operator_class.opcname = required.operator_class))
     ORDER BY required.source_schema, required.source_table, required.source_column
  LOOP
    index_name := left('board_' || missing.source_table || '_' || missing.source_column, 63);
    EXECUTE format('CREATE INDEX %I ON %I.%I USING %s (%I)', index_name, missing.source_schema,
                   missing.source_table, missing.index_method, missing.source_column);
    EXECUTE format('COMMENT ON INDEX %I.%I IS %L', missing.source_schema, index_name, 'board source index');
  END LOOP;
END $$;
