-- Puts the board's triggers on the source tables. From here on every source write keeps the flat rows current.

-- The triggers board.expected_source_triggers() asks for that are not on their table, or are there but do not fire
-- always: three statement triggers for each row of the list, after insert, after update and after delete. A table
-- that does not exist misses all of its triggers.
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

-- No source change before this moment reached the board, so every flat row is computed now, in this transaction, with
-- source writes waiting. On a new database this is the first build. When this migration is applied again, after the
-- source tables were replaced, it is the rebuild on the new tables.

-- A table that was just created and filled has no statistics, and a GIN index that existed while it was filled
-- holds its entries in a pending list that every lookup reads through. Autovacuum corrects both, but not before
-- the rebuild, whose lock on the source tables keeps it out. Without these two steps the
-- rebuild runs many times longer.
DO $$
DECLARE
  source       record;
  source_index regclass;
BEGIN
  FOR source IN SELECT DISTINCT source_schema, source_table FROM board.expected_source_triggers() LOOP
    EXECUTE format('ANALYZE %I.%I', source.source_schema, source.source_table);
  END LOOP;
  FOR source_index IN
    SELECT index_entry.indexrelid::regclass
      FROM (SELECT DISTINCT source_schema, source_table FROM board.required_source_indexes()) required
      JOIN pg_index index_entry
        ON index_entry.indrelid = to_regclass(format('%I.%I', required.source_schema, required.source_table))
      JOIN pg_class index_class ON index_class.oid = index_entry.indexrelid
      JOIN pg_am access_method ON access_method.oid = index_class.relam
     WHERE access_method.amname = 'gin'
  LOOP
    PERFORM gin_clean_pending_list(source_index);
  END LOOP;
END $$;

-- The chunk size is set for the migration transaction by whoever runs the migrations: the database service, from
-- its setting for the build chunk. A change is logged for each corrected row only when the flat table already holds
-- rows: only then can a board be open on it.
SELECT board.rebuild_blocking_source_writes(
  current_setting('board.eagles_per_build_chunk')::int,
  log_changes => EXISTS (SELECT 1 FROM board.eagle_row));
