SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW board.trigger_status AS
SELECT source_schema.nspname AS schema, source_table.relname AS "table", trigger_definition.tgname AS trigger,
       trigger_definition.tgenabled AS enabled, trigger_definition.tgenabled = 'A' AS ok
  FROM pg_trigger trigger_definition
  JOIN pg_class source_table ON source_table.oid = trigger_definition.tgrelid
  JOIN pg_namespace source_schema ON source_schema.oid = source_table.relnamespace
 WHERE trigger_definition.tgname LIKE 'board\_%' AND NOT trigger_definition.tgisinternal
 ORDER BY 1, 2, 3;

-- Every way an expected source trigger can be absent or wrong, and every board trigger that is not expected.
-- A source table that was replaced by a new one of the same name shows here as 'trigger missing'.
CREATE OR REPLACE VIEW board.trigger_problems AS
WITH expected AS (
  SELECT expected_trigger.source_schema, expected_trigger.source_table,
         expected_trigger.name_prefix || '_' || trigger_event.suffix AS trigger_name,
         expected_trigger.function_name, expected_trigger.argument,
         trigger_event.event_bit, trigger_event.old_table, trigger_event.new_table
    FROM board.expected_source_triggers() expected_trigger
   CROSS JOIN (VALUES ('after_insert', 4, NULL, 'new_rows'), ('after_update', 16, 'old_rows', 'new_rows'),
                      ('after_delete', 8, 'old_rows', NULL)) AS trigger_event(suffix, event_bit, old_table, new_table)
), found AS (
  SELECT expected.*, source_relation.oid AS relation_oid, source_relation.relkind,
         trigger_row.oid AS trigger_oid, trigger_row.tgenabled, trigger_row.tgtype, trigger_row.tgoldtable,
         trigger_row.tgnewtable, trigger_row.tgnargs, trigger_row.tgargs,
         function_schema.nspname AS found_function_schema, trigger_function.proname AS found_function
    FROM expected
    LEFT JOIN pg_namespace source_namespace ON source_namespace.nspname = expected.source_schema
    LEFT JOIN pg_class source_relation
           ON source_relation.relnamespace = source_namespace.oid AND source_relation.relname = expected.source_table
    LEFT JOIN pg_trigger trigger_row
           ON trigger_row.tgrelid = source_relation.oid AND trigger_row.tgname = expected.trigger_name
          AND NOT trigger_row.tgisinternal
    LEFT JOIN pg_proc trigger_function ON trigger_function.oid = trigger_row.tgfoid
    LEFT JOIN pg_namespace function_schema ON function_schema.oid = trigger_function.pronamespace
), checked AS (
  SELECT source_schema, source_table, trigger_name,
         CASE WHEN relation_oid IS NULL THEN 'source relation missing'
              WHEN relkind <> 'r' THEN 'source relation is not an ordinary table (relkind ' || relkind || ')'
              WHEN trigger_oid IS NULL THEN 'trigger missing'
              WHEN tgenabled <> 'A' THEN 'trigger not ENABLE ALWAYS (tgenabled ' || tgenabled || ')'
              WHEN found_function_schema <> 'board' OR found_function <> function_name
                THEN 'calls ' || found_function_schema || '.' || found_function
              WHEN tgtype & 1 <> 0 OR tgtype & 2 <> 0 OR tgtype & 28 <> event_bit
                THEN 'wrong level/timing/event (tgtype ' || tgtype || ')'
              WHEN tgoldtable IS DISTINCT FROM old_table OR tgnewtable IS DISTINCT FROM new_table
                THEN 'wrong transition tables'
              WHEN (argument IS NULL AND tgnargs <> 0)
                OR (argument IS NOT NULL AND (tgnargs <> 1 OR encode(tgargs, 'escape') <> argument || '\000'))
                THEN 'wrong trigger argument'
         END AS problem
    FROM found
)
SELECT source_schema AS schema, source_table AS "table", trigger_name AS trigger, problem
  FROM checked WHERE problem IS NOT NULL
UNION ALL
SELECT source_namespace.nspname, source_relation.relname, trigger_row.tgname, 'unexpected board trigger'
  FROM pg_trigger trigger_row
  JOIN pg_class source_relation ON source_relation.oid = trigger_row.tgrelid
  JOIN pg_namespace source_namespace ON source_namespace.oid = source_relation.relnamespace
 WHERE NOT trigger_row.tgisinternal
   AND (trigger_row.tgname LIKE 'board\_%'
        OR trigger_row.tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board')))
   AND NOT EXISTS (SELECT 1 FROM expected WHERE expected.source_schema = source_namespace.nspname
                    AND expected.source_table = source_relation.relname AND expected.trigger_name = trigger_row.tgname);

-- Indexes the board cannot do without. A source lookup is satisfied by any valid, unconditional index that leads with
-- the column, whatever its name and owner; a board index is checked by name. An index that does not exist is neither
-- invalid nor unready, so it is looked for explicitly.
CREATE OR REPLACE VIEW board.index_problems AS
WITH board_index(index_name) AS (VALUES
  ('eagle_row_fox'), ('eagle_row_owl'), ('eagle_row_boar'), ('eagle_row_otter'), ('eagle_row_moose'),
  ('eagle_row_wolves'), ('eagle_row_hawks'), ('eagle_row_elephant'), ('eagle_row_hornets'), ('eagle_row_geo'),
  ('change_log_transaction_id'), ('change_log_changed_at'), ('eagle_sync_queue_eagle')
)
SELECT source_schema AS schema, source_table AS "table", source_column AS "column", problem
  FROM board.missing_source_indexes()
UNION ALL
SELECT 'board', board_table.relname, board_index.index_name,
       CASE WHEN index_entry.indexrelid IS NULL THEN 'board index missing' ELSE 'board index invalid or unready' END
  FROM board_index
  LEFT JOIN pg_index index_entry ON index_entry.indexrelid = to_regclass('board.' || quote_ident(board_index.index_name))
  LEFT JOIN pg_class board_table ON board_table.oid = index_entry.indrelid
 WHERE index_entry.indexrelid IS NULL OR NOT (index_entry.indisvalid AND index_entry.indisready);

-- Read through a function so that no board view depends on a source table: a view that did would make DROP TABLE on
-- that table fail, or be dropped with it under CASCADE.
CREATE OR REPLACE FUNCTION board.source_eagle_count() RETURNS bigint
LANGUAGE sql STABLE AS $$ SELECT count(*) FROM {{i:eagle@schema}}.{{i:eagle}} $$;

-- An empty queue and a running worker do not show that the flat rows are right: missing work is found by the trigger
-- and index problems here, stale rows by board.count_stale_rows().
CREATE OR REPLACE VIEW board.health AS
SELECT (SELECT count(*) FROM board.trigger_status WHERE NOT ok)  AS triggers_not_always,
       (SELECT count(*) FROM board.eagle_sync_queue)          AS queued_eagles,
       (SELECT count(*) FROM board.eagle_sync_queue WHERE failed_attempts > 0) AS failing_eagles,
       (SELECT min(queued_at) FROM board.eagle_sync_queue WHERE failed_attempts = 0) AS oldest_queued_at,
       (SELECT max(changed_at) FROM board.change_log)            AS last_change_at,
       (SELECT max(sequence) FROM board.change_log)              AS last_change_sequence,
       (SELECT count(*) FROM board.eagle_row)                    AS eagle_rows,
       board.source_eagle_count()                                AS eagle_source_rows,
       (SELECT count(*) FROM board.trigger_problems)             AS trigger_problems,
       (SELECT count(*) FROM board.index_problems)               AS index_problems,
       (SELECT initial_build_completed_at FROM board.install_state) AS initial_build_completed_at;

CREATE OR REPLACE FUNCTION board.missing_and_leftover_rows(OUT missing bigint, OUT extra bigint)
LANGUAGE sql STABLE AS $$
  SELECT (SELECT count(*) FROM {{i:eagle@schema}}.{{i:eagle}} source_row
           WHERE NOT EXISTS (SELECT 1 FROM board.eagle_row board_row WHERE board_row.eagle_id = source_row.{{i:eagle.id}}::text)),
         (SELECT count(*) FROM board.eagle_row board_row
           WHERE NOT EXISTS (SELECT 1 FROM {{i:eagle@schema}}.{{i:eagle}} source_row WHERE source_row.{{i:eagle.id}}::text = board_row.eagle_id))
$$;
