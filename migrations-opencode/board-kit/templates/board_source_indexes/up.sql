-- board source indexes
-- Every lookup the board makes in a source table, and the index that serves it. Without one of them a trigger or
-- the build scans a whole table for every row it handles.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION board.required_source_indexes()
RETURNS TABLE (source_schema text, source_table text, source_column text, index_method text, operator_class text)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    -- Columns the row computation joins on. A primary key or unique index already serves these.
    ('{{eagle@schema}}', '{{eagle}}', '{{eagle.id}}', 'btree', NULL),
    ('{{moose@schema}}', '{{moose}}', '{{moose.id}}', 'btree', NULL),
    ('{{otter@schema}}', '{{otter}}', '{{otter.id}}', 'btree', NULL),
    ('{{boar@schema}}', '{{boar}}', '{{boar.id}}', 'btree', NULL),
    ('{{hawk@schema}}', '{{hawk}}', '{{hawk.id}}', 'btree', NULL),
    ('{{elephant@schema}}', '{{elephant}}', '{{elephant.id}}', 'btree', NULL),
    ('{{hornet@schema}}', '{{hornet}}', '{{hornet.id}}', 'btree', NULL),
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

-- The required lookups that no index serves, and why. A lookup is served by any valid, unconditional index that
-- leads with the column, whatever its name and owner. Reads the catalog only.
CREATE OR REPLACE FUNCTION board.missing_source_indexes()
RETURNS TABLE (source_schema text, source_table text, source_column text, index_method text, problem text)
LANGUAGE sql STABLE AS $$
  SELECT required.source_schema, required.source_table, required.source_column, required.index_method,
         CASE WHEN source_relation.oid IS NULL THEN 'source relation missing'
              WHEN source_column.attnum IS NULL THEN 'source column missing'
              ELSE 'no valid ' || required.index_method || ' index leads with this column' END
    FROM board.required_source_indexes() required
    LEFT JOIN pg_namespace source_namespace ON source_namespace.nspname = required.source_schema
    LEFT JOIN pg_class source_relation
           ON source_relation.relnamespace = source_namespace.oid AND source_relation.relname = required.source_table
    LEFT JOIN pg_attribute source_column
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
$$;

-- Creates each missing index as board_<table>_<column>, with a comment that marks it as the board's: the rollback
-- drops only those, and the source replacement job puts them back. Hasura applies a migration inside a transaction,
-- where CREATE INDEX CONCURRENTLY is not allowed, so writes to a table wait while its index is built.
-- Returns the number of indexes created. Safe to run again.
CREATE OR REPLACE FUNCTION board.create_missing_source_indexes()
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  missing       record;
  index_name    text;
  created_count int := 0;
BEGIN
  FOR missing IN
    SELECT * FROM board.missing_source_indexes() ORDER BY source_schema, source_table, source_column
  LOOP
    IF missing.problem NOT LIKE 'no valid %' THEN
      RAISE EXCEPTION 'cannot index %.% (%): %',
                      missing.source_schema, missing.source_table, missing.source_column, missing.problem;
    END IF;
    index_name := left('board_' || missing.source_table || '_' || missing.source_column, 63);
    IF to_regclass(format('%I.%I', missing.source_schema, index_name)) IS NOT NULL THEN
      RAISE EXCEPTION '%.% exists but does not serve the lookup on column %: it is invalid or was changed. Inspect it, drop it if it is the board''s, and run again',
                      missing.source_schema, index_name, missing.source_column;
    END IF;
    EXECUTE format('CREATE INDEX %I ON %I.%I USING %s (%I)', index_name, missing.source_schema,
                   missing.source_table, missing.index_method, missing.source_column);
    EXECUTE format('COMMENT ON INDEX %I.%I IS %L', missing.source_schema, index_name, 'board source index');
    created_count := created_count + 1;
  END LOOP;
  RETURN created_count;
END $$;

SELECT board.create_missing_source_indexes();
