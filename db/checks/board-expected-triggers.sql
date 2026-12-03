-- Synthetic Herd database: board-expected-triggers.sql
WITH expected_install(source_schema, source_table, name_prefix, function_name, argument) AS (VALUES
  ('herd','eagle','board','on_eagle_change',NULL), ('herd','moose','board','on_moose_change',NULL),
  ('herd','otter','board','on_otter_change',NULL), ('herd','badger','board','on_badger_change',NULL),
  ('herd','fox','board','on_fox_change',NULL), ('herd','owl','board','on_owl_or_boar_change','owlId'),
  ('herd','boar','board','on_owl_or_boar_change','boarId'), ('herd','wolf','board','on_wolf_change',NULL),
  ('herd','hawk','board','on_hawk_change',NULL), ('herd','elephant','board','on_elephant_change',NULL),
  ('zoo','hornet_main','board','on_hornet_change',NULL), ('herd','eaglePolicy','board','on_eagle_policy_or_score_change',NULL),
  ('herd','eagleScore','board','on_eagle_policy_or_score_change',NULL), ('herd','mooseEssence','board','on_moose_essence_change',NULL),
  ('herd','preset','board','on_preset_change',NULL),
  ('herd','wolf','board_name_change','on_wolf_or_hawk_name_change',NULL), ('herd','hawk','board_name_change','on_wolf_or_hawk_name_change',NULL),
  ('herd','wolf','board_filter_option_change','on_filter_option_source_change',NULL),
  ('herd','boar','board_filter_option_change','on_filter_option_source_change',NULL)
), expected_event(suffix, event_bit, old_table, new_table) AS (VALUES

  ('after_insert', 4, NULL, 'new_rows'), ('after_update', 16, 'old_rows', 'new_rows'), ('after_delete', 8, 'old_rows', NULL)
), expected AS (
  SELECT source_schema, source_table, name_prefix || '_' || suffix AS trigger_name, function_name, argument,
         event_bit, old_table, new_table
    FROM expected_install CROSS JOIN expected_event
), found AS (
  SELECT expected.*, source_relation.oid AS relation_oid, source_relation.relkind,
         trigger_row.oid AS trigger_oid, trigger_row.tgenabled, trigger_row.tgtype, trigger_row.tgoldtable, trigger_row.tgnewtable,
         trigger_row.tgnargs, trigger_row.tgargs, function_schema.nspname AS found_function_schema, trigger_function.proname AS found_function
    FROM expected
    LEFT JOIN pg_namespace source_namespace ON source_namespace.nspname = expected.source_schema
    LEFT JOIN pg_class source_relation ON source_relation.relnamespace = source_namespace.oid AND source_relation.relname = expected.source_table
    LEFT JOIN pg_trigger trigger_row ON trigger_row.tgrelid = source_relation.oid AND trigger_row.tgname = expected.trigger_name AND NOT trigger_row.tgisinternal
    LEFT JOIN pg_proc trigger_function ON trigger_function.oid = trigger_row.tgfoid
    LEFT JOIN pg_namespace function_schema ON function_schema.oid = trigger_function.pronamespace
)
SELECT source_schema, source_table, trigger_name,
       CASE WHEN relation_oid IS NULL THEN 'source relation missing'
            WHEN relkind <> 'r' THEN 'source relation is not an ordinary table (relkind ' || relkind || ')'
            WHEN trigger_oid IS NULL THEN 'trigger missing'
            WHEN tgenabled <> 'A' THEN 'trigger not ENABLE ALWAYS (tgenabled ' || tgenabled || ')'
            WHEN found_function_schema <> 'board' OR found_function <> function_name THEN 'calls ' || found_function_schema || '.' || found_function
            WHEN tgtype & 1 <> 0 OR tgtype & 2 <> 0 OR tgtype & 28 <> event_bit THEN 'wrong level/timing/event (tgtype ' || tgtype || ')'
            WHEN tgoldtable IS DISTINCT FROM old_table OR tgnewtable IS DISTINCT FROM new_table THEN 'wrong transition tables'
            WHEN (argument IS NULL AND tgnargs <> 0) OR (argument IS NOT NULL AND (tgnargs <> 1 OR encode(tgargs, 'escape') <> argument || '\000')) THEN 'wrong trigger argument'
       END AS problem
  FROM found
 WHERE relation_oid IS NULL OR relkind <> 'r' OR trigger_oid IS NULL OR tgenabled <> 'A'
    OR found_function_schema <> 'board' OR found_function <> function_name
    OR tgtype & 1 <> 0 OR tgtype & 2 <> 0 OR tgtype & 28 <> event_bit
    OR tgoldtable IS DISTINCT FROM old_table OR tgnewtable IS DISTINCT FROM new_table
    OR (argument IS NULL AND tgnargs <> 0) OR (argument IS NOT NULL AND (tgnargs <> 1 OR encode(tgargs, 'escape') <> argument || '\000'))
UNION ALL

SELECT source_namespace.nspname, source_relation.relname, trigger_row.tgname, 'unexpected board trigger'
  FROM pg_trigger trigger_row
  JOIN pg_class source_relation ON source_relation.oid = trigger_row.tgrelid
  JOIN pg_namespace source_namespace ON source_namespace.oid = source_relation.relnamespace
 WHERE NOT trigger_row.tgisinternal
   AND (trigger_row.tgname LIKE 'board\_%' OR trigger_row.tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board')))
   AND NOT EXISTS (SELECT 1 FROM expected WHERE expected.source_schema = source_namespace.nspname
                    AND expected.source_table = source_relation.relname AND expected.trigger_name = trigger_row.tgname)
 ORDER BY 1, 2, 3;
