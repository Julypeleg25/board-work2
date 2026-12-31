-- Every lookup the board makes in a source table, and the index that serves it. Without one of them a trigger or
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

-- The lookups of the list above that no index serves. A lookup is served by any valid, unconditional index that leads
-- with the column, whatever its name and owner. A lookup whose table or column does not exist is listed too.
CREATE FUNCTION board.missing_source_indexes()
RETURNS TABLE (source_schema text, source_table text, source_column text, index_method text)
LANGUAGE sql STABLE AS $$
  SELECT required.source_schema, required.source_table, required.source_column, required.index_method
    FROM board.required_source_indexes() required
   WHERE NOT EXISTS (
           SELECT 1 FROM pg_index index_entry
             JOIN pg_class index_relation ON index_relation.oid = index_entry.indexrelid
             JOIN pg_am index_access_method ON index_access_method.oid = index_relation.relam
             JOIN pg_opclass index_operator_class ON index_operator_class.oid = index_entry.indclass[0]
             JOIN pg_attribute source_column
               ON source_column.attrelid = index_entry.indrelid AND source_column.attnum = index_entry.indkey[0]
            WHERE index_entry.indrelid = to_regclass(format('%I.%I', required.source_schema, required.source_table))
              AND index_entry.indisvalid AND index_entry.indisready AND index_entry.indpred IS NULL
              AND source_column.attname = required.source_column
              AND index_access_method.amname = required.index_method
              AND (required.operator_class IS NULL OR index_operator_class.opcname = required.operator_class))
   ORDER BY required.source_schema, required.source_table, required.source_column
$$;

-- Creates an index for each lookup that no index serves, and returns how many it created. It can run again at any
-- time: with every lookup served it does nothing. A new index is named board_<table>_<column> and gets a comment
-- that marks it as the board's: the rollback drops only those. It runs inside a transaction, where
-- CREATE INDEX CONCURRENTLY is not allowed, so writes to a table wait while its index is built.
CREATE FUNCTION board.create_missing_source_indexes()
RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  missing       record;
  index_name    text;
  created_count int := 0;
BEGIN
  FOR missing IN SELECT * FROM board.missing_source_indexes() LOOP
    index_name := left('board_' || missing.source_table || '_' || missing.source_column, 63);
    EXECUTE format('CREATE INDEX %I ON %I.%I USING %s (%I)', index_name, missing.source_schema,
                   missing.source_table, missing.index_method, missing.source_column);
    EXECUTE format('COMMENT ON INDEX %I.%I IS %L', missing.source_schema, index_name, 'board source index');
    created_count := created_count + 1;
  END LOOP;
  RETURN created_count;
END $$;

SELECT board.create_missing_source_indexes();
