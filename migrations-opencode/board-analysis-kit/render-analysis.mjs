// Writes the read-only queries of the Board analysis for this repository's real names.
//
//   node render-analysis.mjs --self-test
//   node render-analysis.mjs <names.json> <output folder>
//
// Every query it writes is a single SELECT or SHOW. It changes no name: a name is used exactly as the names file
// gives it. The output folder holds real names and never leaves this repository.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardName, expected, kitFolder, leaks, mask, readNamesFile, realNames, selfTestModel, stop } from './lib.mjs';

class MissingKey extends Error {}

const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;
const ARRAY_TYPES = { 'varchar[]': '_varchar', 'text[]': '_text' };

// What a query may use: real names of the names file and Board names as this repository named them.
function context(model) {
  const tableOf = (tableKey) => model.tables[tableKey] ?? (() => { throw new MissingKey(tableKey); })();
  const columnOf = (key) => {
    const [tableKey, columnKey] = key.split('.');
    const value = tableOf(tableKey).columns[columnKey];
    if (typeof value !== 'string') throw new MissingKey(key);
    return value;
  };
  const b = (identifier) => boardName(model, identifier);
  const presentTables = Object.keys(expected.sourceColumns).filter((tableKey) => model.tables[tableKey]);
  const isKept = (entry) => !entry.onlyWith || Boolean(model.tables[entry.onlyWith]);
  return {
    model, b, presentTables, isKept,
    table: (tableKey) => `"${tableOf(tableKey).schema}"."${tableOf(tableKey).table}"`,
    column: (key) => `"${columnOf(key)}"`,
    columnLiteral: (key) => literal(columnOf(key)),
    boardTable: (identifier) => `board.${b(identifier)}`,
    sourceTables: () => 'source_table(herd_table, schema_name, table_name) AS (VALUES\n'
      + presentTables.map((tableKey) => `    (${literal(tableKey)}, ${literal(model.tables[tableKey].schema)}, ${literal(model.tables[tableKey].table)})`).join(',\n')
      + '\n)',
    sourceColumns: () => {
      const rows = [];
      for (const tableKey of presentTables) {
        for (const [columnKey, declaredFamily] of Object.entries(expected.sourceColumns[tableKey])) {
          const value = model.tables[tableKey].columns[columnKey];
          if (value === undefined) continue;
          const statedArrayType = model.tables[tableKey].arrayTypes[columnKey];
          const family = typeof value === 'object' ? 'jsonb' : (statedArrayType ?? declaredFamily);
          const acceptedTypes = statedArrayType in ARRAY_TYPES ? [ARRAY_TYPES[statedArrayType]] : expected.typeFamilies[family];
          rows.push(`    (${rows.length + 1}, ${literal(tableKey)}, ${literal(columnKey)}, ${literal(model.tables[tableKey].schema)}, `
            + `${literal(model.tables[tableKey].table)}, ${literal(typeof value === 'object' ? value.jsonColumn : value)}, `
            + `${literal(family)}, ${acceptedTypes ? `ARRAY[${acceptedTypes.map(literal).join(', ')}]::text[]` : 'NULL::text[]'})`);
        }
      }
      return 'source_column(ordinal, herd_table, herd_column, schema_name, table_name, column_name, type_family, accepted_types) AS (VALUES\n'
        + rows.join(',\n') + '\n)';
    },
  };
}

// A type name is shown only when it is PostgreSQL's or PostGIS's own; a type this repository made is not named.
const shownType = (attribute, type) => `CASE WHEN ${attribute}.attnum IS NULL THEN NULL
            WHEN ${type}.typnamespace = 'pg_catalog'::regnamespace OR ${type}.typname IN ('geometry', 'geography')
              THEN format_type(${attribute}.atttypid, ${attribute}.atttypmod)
            ELSE 'a type of this repository (typtype ' || ${type}.typtype || ')' END`;

const QUEUE_TIME = "coalesce(row_json ->> 'created_at', row_json ->> 'queued_at')";
const jsonArray = (expression) => `CASE WHEN jsonb_typeof(${expression}) = 'array' THEN ${expression} ELSE '[]'::jsonb END`;

const QUERIES = {
  // ---- A: the names --------------------------------------------------------------------------------------------
  A2: (q) => `WITH ${q.sourceColumns()}
SELECT sc.herd_table, sc.herd_column,
       CASE WHEN rel.oid IS NULL THEN 'TABLE NOT FOUND' WHEN att.attnum IS NULL THEN 'COLUMN NOT FOUND' ELSE 'found' END AS in_the_catalog,
       ${shownType('att', 'typ')} AS column_type,
       sc.type_family AS the_kit_expects,
       CASE WHEN att.attnum IS NULL THEN NULL
            WHEN sc.accepted_types IS NULL THEN 'ok (any type)'
            WHEN typ.typname = ANY (sc.accepted_types) THEN 'ok'
            ELSE 'DIFFERENT TYPE' END AS type_compared,
       att.attnotnull AS not_null
  FROM source_column sc
  LEFT JOIN pg_namespace nsp ON nsp.nspname = sc.schema_name
  LEFT JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = sc.table_name
  LEFT JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attname = sc.column_name AND NOT att.attisdropped
  LEFT JOIN pg_type typ ON typ.oid = att.atttypid
 ORDER BY sc.ordinal;
`,
  A3: (q) => `WITH ${q.sourceTables()},
${q.sourceColumns()}
SELECT st.herd_table,
       rel.oid IS NOT NULL AS found,
       rel.relkind AS relkind,
       rel.relispartition AS is_partition,
       rel.reltuples::bigint AS estimated_rows,
       (SELECT count(*) FROM pg_index ix WHERE ix.indrelid = rel.oid AND ix.indisprimary) AS primary_keys,
       (SELECT count(*) FROM pg_attribute att WHERE att.attrelid = rel.oid AND att.attnum > 0 AND NOT att.attisdropped) AS columns,
       (SELECT count(*) FROM pg_attribute att
         WHERE att.attrelid = rel.oid AND att.attnum > 0 AND NOT att.attisdropped
           AND NOT EXISTS (SELECT 1 FROM source_column sc
                            WHERE sc.herd_table = st.herd_table AND sc.column_name = att.attname)) AS columns_the_names_file_does_not_name
  FROM source_table st
  LEFT JOIN pg_namespace nsp ON nsp.nspname = st.schema_name
  LEFT JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = st.table_name
 ORDER BY st.herd_table;
`,

  // ---- B: the installed Board kit ------------------------------------------------------------------------------
  B1: (q) => `WITH kit(relation_name, relation_kind) AS (VALUES
${[...Object.keys(expected.tables).map((name) => [name, 'r']), ...expected.views.map((name) => [name, 'v']),
    ...expected.indexes.map((index) => [index.name, 'i']), ...expected.sequences.map((name) => [name, 'S'])]
    .map(([name, kind]) => `    (${literal(q.b(name))}, ${literal(kind)})`).join(',\n')}
), found AS (
  SELECT rel.relname::text AS relation_name, rel.relkind::text AS relation_kind, rel.reltuples::bigint AS estimated_rows,
         CASE WHEN rel.relkind IN ('r', 'i', 'm') THEN pg_size_pretty(pg_relation_size(rel.oid)) END AS size
    FROM pg_class rel
   WHERE rel.relnamespace = to_regnamespace('board') AND rel.relkind IN ('r', 'i', 'S', 'v', 'm', 'p')
)
SELECT coalesce(found.relation_kind, kit.relation_kind) AS kind,
       coalesce(found.relation_name, kit.relation_name) AS relation_name,
       CASE WHEN found.relation_name IS NULL THEN 'IN THE CURRENT KIT, NOT HERE'
            WHEN kit.relation_name IS NULL THEN 'HERE, NOT IN THE CURRENT KIT'
            ELSE 'same name' END AS compared,
       found.estimated_rows, found.size
  FROM found
  FULL JOIN kit ON kit.relation_name = found.relation_name AND kit.relation_kind = found.relation_kind
 ORDER BY 1, 2;
`,
  B2: (q) => `WITH kit(table_name, column_name, column_type, not_null) AS (VALUES
${Object.entries(expected.tables).flatMap(([tableName, columns]) => columns.map((column) =>
    `    (${literal(q.b(tableName))}, ${literal(q.b(column.name))}, ${literal(column.type)}, ${column.notNull})`)).join(',\n')}
), found AS (
  SELECT rel.relname::text AS table_name, att.attname::text AS column_name, att.attnum AS ordinal,
         format_type(att.atttypid, att.atttypmod) AS column_type, att.attnotnull AS not_null,
         pg_get_expr(def.adbin, def.adrelid) AS column_default
    FROM pg_class rel
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum > 0 AND NOT att.attisdropped
    LEFT JOIN pg_attrdef def ON def.adrelid = att.attrelid AND def.adnum = att.attnum
   WHERE rel.relnamespace = to_regnamespace('board') AND rel.relkind = 'r'
)
SELECT coalesce(found.table_name, kit.table_name) AS table_name,
       coalesce(found.column_name, kit.column_name) AS column_name,
       CASE WHEN found.column_name IS NULL THEN 'IN THE CURRENT KIT, NOT HERE'
            WHEN kit.column_name IS NULL THEN 'HERE, NOT IN THE CURRENT KIT'
            WHEN found.column_type <> kit.column_type OR found.not_null <> kit.not_null THEN 'DIFFERENT'
            ELSE 'same' END AS compared,
       found.column_type AS type_here, kit.column_type AS type_in_the_kit,
       found.not_null AS not_null_here, kit.not_null AS not_null_in_the_kit,
       found.column_default AS default_here
  FROM found
  FULL JOIN kit ON kit.table_name = found.table_name AND kit.column_name = found.column_name
 ORDER BY 1, found.ordinal NULLS LAST, 2;
`,
  B3: (q) => `WITH kit(table_name, constraint_name) AS (VALUES
${expected.constraints.map((constraint) => `    (${literal(q.b(constraint.table))}, ${literal(q.b(constraint.name))})`).join(',\n')}
), found AS (
  SELECT rel.relname::text AS table_name, con.conname::text AS constraint_name, con.contype::text AS constraint_type,
         pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
   WHERE rel.relnamespace = to_regnamespace('board')
)
SELECT coalesce(found.table_name, kit.table_name) AS table_name,
       coalesce(found.constraint_name, kit.constraint_name) AS constraint_name,
       CASE WHEN found.constraint_name IS NULL THEN 'IN THE CURRENT KIT, NOT HERE'
            WHEN kit.constraint_name IS NULL THEN 'HERE, NOT IN THE CURRENT KIT'
            ELSE 'same name' END AS compared,
       found.constraint_type, found.definition
  FROM found
  FULL JOIN kit ON kit.table_name = found.table_name AND kit.constraint_name = found.constraint_name
 ORDER BY 1, 2;
`,
  B4: (q) => `WITH kit(index_name, table_name, definition) AS (VALUES
${expected.indexes.map((index) => `    (${literal(q.b(index.name))}, ${literal(q.b(index.table))}, ${literal(index.definition)})`).join(',\n')}
), found AS (
  SELECT index_relation.relname::text AS index_name, table_relation.relname::text AS table_name,
         pg_get_indexdef(ix.indexrelid) AS definition, ix.indisvalid AS is_valid,
         pg_size_pretty(pg_relation_size(ix.indexrelid)) AS size
    FROM pg_index ix
    JOIN pg_class index_relation ON index_relation.oid = ix.indexrelid
    JOIN pg_class table_relation ON table_relation.oid = ix.indrelid
   WHERE table_relation.relnamespace = to_regnamespace('board')
)
SELECT coalesce(found.table_name, kit.table_name) AS table_name,
       coalesce(found.index_name, kit.index_name) AS index_name,
       CASE WHEN found.index_name IS NULL THEN 'IN THE CURRENT KIT, NOT HERE'
            WHEN kit.index_name IS NULL THEN 'HERE, NOT IN THE CURRENT KIT'
            ELSE 'same name' END AS compared,
       found.is_valid, found.size, found.definition AS definition_here, kit.definition AS definition_in_the_kit
  FROM found
  FULL JOIN kit ON kit.index_name = found.index_name AND kit.table_name = found.table_name
 ORDER BY 1, 2;
`,
  B5: (q) => `WITH kit(routine_name, routine_kind, input_arguments) AS (VALUES
${expected.routines.filter((routine) => routine.name !== 'on_moose_essence_change' || q.model.tables.mooseEssence)
    .map((routine) => `    (${literal(q.b(routine.name))}, ${literal(routine.kind)}, ${routine.inputArguments})`).join(',\n')}
), found AS (
  SELECT routine.proname::text AS routine_name, routine.prokind::text AS routine_kind, routine.pronargs::int AS input_arguments,
         pg_get_function_identity_arguments(routine.oid) AS arguments, routine.prosecdef AS is_security_definer,
         array_to_string(routine.proconfig, ', ') AS settings, md5(routine.prosrc) AS body_md5,
         length(routine.prosrc) AS body_length
    FROM pg_proc routine
   WHERE routine.pronamespace = to_regnamespace('board')
)
SELECT coalesce(found.routine_name, kit.routine_name) AS routine_name,
       CASE WHEN found.routine_name IS NULL THEN 'IN THE CURRENT KIT, NOT HERE'
            WHEN kit.routine_name IS NULL THEN 'HERE, NOT IN THE CURRENT KIT'
            WHEN found.routine_kind <> kit.routine_kind OR found.input_arguments <> kit.input_arguments THEN 'DIFFERENT KIND OR ARGUMENTS'
            ELSE 'same name and argument count' END AS compared,
       found.routine_kind AS kind_here, found.arguments AS arguments_here, kit.input_arguments AS argument_count_in_the_kit,
       found.is_security_definer, found.settings, found.body_length, found.body_md5
  FROM found
  FULL JOIN kit ON kit.routine_name = found.routine_name
 ORDER BY 1;
`,
  B6: (q) => {
    const kitRows = expected.sourceTriggers.filter((trigger) => q.isKept(trigger) && q.model.tables[trigger.table]).map((trigger) => {
      const argument = trigger.argumentKey ? q.columnLiteral(trigger.argumentKey)
        : (trigger.argument === null ? 'NULL::text' : literal(q.b(trigger.argument)));
      return `    (${literal(trigger.table)}, ${literal(trigger.name)}, ${literal(q.b(trigger.function))}, ${argument})`;
    });
    return `WITH ${q.sourceTables()},
kit(herd_table, trigger_name, function_name, argument) AS (VALUES
${kitRows.join(',\n')}
), found AS (
  SELECT st.herd_table, trg.tgname::text AS trigger_name, trg.tgenabled::text AS enabled,
         (trg.tgtype & 1) = 1 AS is_row_trigger,
         function_schema.nspname::text AS function_schema, trigger_function.proname::text AS function_name,
         CASE WHEN trg.tgnargs = 0 THEN NULL ELSE split_part(encode(trg.tgargs, 'escape'), '\\000', 1) END AS argument
    FROM pg_trigger trg
    JOIN pg_class rel ON rel.oid = trg.tgrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_proc trigger_function ON trigger_function.oid = trg.tgfoid
    JOIN pg_namespace function_schema ON function_schema.oid = trigger_function.pronamespace
    LEFT JOIN source_table st ON st.schema_name = nsp.nspname AND st.table_name = rel.relname
   WHERE NOT trg.tgisinternal
     AND (function_schema.nspname = 'board' OR trg.tgname LIKE 'board\\_%')
)
SELECT coalesce(found.herd_table, kit.herd_table, '(a table the names file does not name)') AS herd_table,
       coalesce(found.trigger_name, kit.trigger_name) AS trigger_name,
       CASE WHEN found.trigger_name IS NULL THEN 'IN THE CURRENT KIT, NOT HERE'
            WHEN kit.trigger_name IS NULL THEN 'HERE, NOT IN THE CURRENT KIT'
            WHEN found.function_schema <> 'board' OR found.function_name <> kit.function_name THEN 'DIFFERENT FUNCTION'
            WHEN found.argument IS DISTINCT FROM kit.argument THEN 'DIFFERENT ARGUMENT'
            WHEN found.enabled <> 'A' THEN 'NOT ENABLE ALWAYS'
            WHEN found.is_row_trigger THEN 'ROW TRIGGER'
            ELSE 'same' END AS compared,
       found.enabled, found.is_row_trigger, found.function_schema = 'board' AS function_is_in_board,
       found.function_name AS function_here, kit.function_name AS function_in_the_kit,
       found.argument IS NOT NULL AS has_argument_here, kit.argument IS NOT NULL AS has_argument_in_the_kit
  FROM found
  FULL JOIN kit ON kit.herd_table = found.herd_table AND kit.trigger_name = found.trigger_name
 ORDER BY 1, 2;
`;
  },
  B7: (q) => {
    const rows = expected.sourceIndexes.filter(q.isKept).map((lookup) => {
      const [tableKey, columnKey] = lookup.column.split('.');
      const table = q.model.tables[tableKey];
      const column = table?.columns[columnKey];
      if (!table) throw new MissingKey(tableKey);
      return `    (${literal(tableKey)}, ${literal(columnKey)}, ${literal(table.schema)}, ${literal(table.table)}, `
        + `${typeof column === 'string' ? literal(column) : 'NULL::text'}, ${literal(lookup.method)}, `
        + `${lookup.operatorClass === null ? 'NULL::text' : literal(lookup.operatorClass)})`;
    });
    return `WITH required(herd_table, herd_column, schema_name, table_name, column_name, index_method, operator_class) AS (VALUES
${rows.join(',\n')}
), serving AS (
  SELECT required.herd_table, required.herd_column, index_relation.oid AS index_oid,
         index_relation.reloptions AS index_options
    FROM required
    JOIN pg_namespace nsp ON nsp.nspname = required.schema_name
    JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = required.table_name
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attname = required.column_name AND NOT att.attisdropped
    JOIN pg_index ix ON ix.indrelid = rel.oid AND ix.indisvalid AND ix.indisready AND ix.indpred IS NULL
                    AND ix.indkey[0] = att.attnum
    JOIN pg_class index_relation ON index_relation.oid = ix.indexrelid
    JOIN pg_am access_method ON access_method.oid = index_relation.relam AND access_method.amname = required.index_method
    JOIN pg_opclass operator_class ON operator_class.oid = ix.indclass[0]
   WHERE required.operator_class IS NULL OR operator_class.opcname = required.operator_class
)
SELECT required.herd_table, required.herd_column, required.index_method,
       CASE WHEN required.column_name IS NULL THEN 'THE NAMES FILE HAS NO NAME FOR IT' ELSE 'named' END AS in_the_names_file,
       count(serving.index_oid) AS indexes_that_serve_it,
       count(serving.index_oid) FILTER (WHERE obj_description(serving.index_oid, 'pg_class') = 'board source index') AS of_which_made_by_the_board,
       string_agg(coalesce(array_to_string(serving.index_options, ','), 'default options'), ' | ')
         FILTER (WHERE serving.index_oid IS NOT NULL) AS index_options
  FROM required
  LEFT JOIN serving ON serving.herd_table = required.herd_table AND serving.herd_column = required.herd_column
 GROUP BY required.herd_table, required.herd_column, required.index_method, required.column_name
 ORDER BY 1, 2;
`;
  },
  B8: (q) => `WITH ${q.sourceTables()}
SELECT coalesce(st.herd_table, '(a table the names file does not name)') AS herd_table,
       access_method.amname AS index_method, count(*) AS indexes_made_by_the_board,
       string_agg(coalesce(array_to_string(index_relation.reloptions, ','), 'default options'), ' | ') AS index_options
  FROM pg_class index_relation
  JOIN pg_index ix ON ix.indexrelid = index_relation.oid
  JOIN pg_class rel ON rel.oid = ix.indrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  JOIN pg_am access_method ON access_method.oid = index_relation.relam
  LEFT JOIN source_table st ON st.schema_name = nsp.nspname AND st.table_name = rel.relname
 WHERE index_relation.relkind = 'i' AND obj_description(index_relation.oid, 'pg_class') = 'board source index'
 GROUP BY 1, 2
 ORDER BY 1, 2;
`,
  B9: (q) => `SELECT kind, count(*) AS change_rows, min(changed_at) AS oldest, max(changed_at) AS newest,
       kind IN (${expected.changeKinds.join(', ')}) AS kind_is_in_the_current_kit
  FROM ${q.boardTable('change_log')}
 GROUP BY kind
 ORDER BY kind;
`,
  B10: (q) => `WITH ${q.sourceTables()}
SELECT change_row.kind,
       row_json.value ->> 'operation' AS operation,
       coalesce(row_json.value ->> 'impact', '(no impact column)') AS impact,
       CASE WHEN NOT row_json.value ? 'source_table' THEN '(no source_table column)'
            WHEN row_json.value ->> 'source_table' IS NULL THEN '(empty)'
            ELSE coalesce((SELECT string_agg(st.herd_table, ' or ' ORDER BY st.herd_table) FROM source_table st
                            WHERE st.table_name = row_json.value ->> 'source_table'),
                          '(a table the names file does not name)') END AS source_table,
       count(*) AS change_rows
  FROM ${q.boardTable('change_log')} change_row
 CROSS JOIN LATERAL (SELECT to_jsonb(change_row) AS value) row_json
 GROUP BY 1, 2, 3, 4
 ORDER BY 1, 2, 3, 4;
`,
  B11: (q) => `SELECT count(*) AS change_rows, min(changed_at) AS oldest, max(changed_at) AS newest, now() AS read_at,
       pg_size_pretty(pg_total_relation_size(${literal(q.boardTable('change_log'))})) AS total_size
  FROM ${q.boardTable('change_log')};
`,
  B12: (q) => `SELECT to_regclass(${literal(q.boardTable('install_state'))}) IS NOT NULL AS install_state_table_exists;
`,
  B13: (q) => `SELECT * FROM ${q.boardTable('install_state')};
`,
  B14: (q) => `SELECT (SELECT count(*) FROM ${q.table('eagle')}) AS source_eagles,
       (SELECT count(*) FROM ${q.boardTable('eagle_row')}) AS flat_rows,
       (SELECT count(*) FROM ${q.table('eagle')} source_row
         WHERE NOT EXISTS (SELECT 1 FROM ${q.boardTable('eagle_row')} flat_row
                            WHERE flat_row.${q.b('eagle_id')} = source_row.${q.column('eagle.id')}::text)) AS source_eagles_without_flat_row,
       (SELECT count(*) FROM ${q.boardTable('eagle_row')} flat_row
         WHERE NOT EXISTS (SELECT 1 FROM ${q.table('eagle')} source_row
                            WHERE source_row.${q.column('eagle.id')}::text = flat_row.${q.b('eagle_id')})) AS flat_rows_without_source_eagle;
`,

  // ---- C: the renamed column -----------------------------------------------------------------------------------
  C2: (q) => `SELECT 'source table moose, the name the names file gives' AS place,
       EXISTS (SELECT 1 FROM pg_attribute att
                WHERE att.attrelid = to_regclass(${literal(q.table('moose'))}) AND att.attname = ${q.columnLiteral('moose.isBlocked')}
                  AND att.attnum > 0 AND NOT att.attisdropped) AS column_exists
UNION ALL
SELECT 'source table moose, OTHER_NAME_HERE',
       EXISTS (SELECT 1 FROM pg_attribute att
                WHERE att.attrelid = to_regclass(${literal(q.table('moose'))}) AND att.attname = 'OTHER_NAME_HERE'
                  AND att.attnum > 0 AND NOT att.attisdropped)
UNION ALL
SELECT 'flat table, column ' || flat_column.name,
       EXISTS (SELECT 1 FROM pg_attribute att
                WHERE att.attrelid = to_regclass(${literal(q.boardTable('eagle_row'))}) AND att.attname = flat_column.name
                  AND att.attnum > 0 AND NOT att.attisdropped)
  FROM (VALUES (${literal(q.b('moose_is_blocked'))}), (${literal(q.b('moose_is_prevented'))})) AS flat_column(name);
`,
  C3: (q) => `SELECT routine.proname AS routine_name,
       position(${q.columnLiteral('moose.isBlocked')} in routine.prosrc) > 0 AS uses_the_name_of_the_names_file,
       position('OTHER_NAME_HERE' in routine.prosrc) > 0 AS uses_the_other_name,
       position(${literal(q.b('moose_is_blocked'))} in routine.prosrc) > 0 AS uses_flat_moose_is_blocked,
       position(${literal(q.b('moose_is_prevented'))} in routine.prosrc) > 0 AS uses_flat_moose_is_prevented
  FROM pg_proc routine
 WHERE routine.pronamespace = to_regnamespace('board')
   AND (position(${q.columnLiteral('moose.isBlocked')} in routine.prosrc) > 0
        OR position('OTHER_NAME_HERE' in routine.prosrc) > 0
        OR position(${literal(q.b('moose_is_blocked'))} in routine.prosrc) > 0
        OR position(${literal(q.b('moose_is_prevented'))} in routine.prosrc) > 0)
 ORDER BY 1;
`,

  // ---- D: the sync queue ---------------------------------------------------------------------------------------
  D1: (q) => `SELECT att.attnum AS ordinal, att.attname AS column_name, format_type(att.atttypid, att.atttypmod) AS column_type,
       att.attnotnull AS not_null, pg_get_expr(def.adbin, def.adrelid) AS column_default
  FROM pg_attribute att
  LEFT JOIN pg_attrdef def ON def.adrelid = att.attrelid AND def.adnum = att.attnum
 WHERE att.attrelid = to_regclass(${literal(q.boardTable('eagle_sync_queue'))}) AND att.attnum > 0 AND NOT att.attisdropped
 ORDER BY att.attnum;
`,
  D2: (q) => `SELECT now() AS read_at,
       count(*) AS queue_rows,
       count(DISTINCT row_json ->> ${literal(q.b('eagle_id'))}) AS queued_eagles,
       min(${QUEUE_TIME}) AS oldest_queued_at,
       max(${QUEUE_TIME}) AS newest_queued_at,
       count(*) FILTER (WHERE (row_json ->> 'failed_attempts')::int > 0) AS rows_that_failed_in_the_queue_worker,
       max((row_json ->> 'failed_attempts')::int) AS most_failed_attempts,
       count(*) FILTER (WHERE row_json ->> 'retry_at' IS NOT NULL) AS rows_with_a_retry_time
  FROM ${q.boardTable('eagle_sync_queue')} queue_row
 CROSS JOIN LATERAL to_jsonb(queue_row) AS row_json;
`,
  D3: (q) => `SELECT coalesce(row_json ->> 'queue_reason', '(the queue has no queue_reason column)') AS queue_reason,
       count(*) AS queue_rows, min(${QUEUE_TIME}) AS oldest_queued_at, max(${QUEUE_TIME}) AS newest_queued_at
  FROM ${q.boardTable('eagle_sync_queue')} queue_row
 CROSS JOIN LATERAL to_jsonb(queue_row) AS row_json
 GROUP BY 1
 ORDER BY 1;
`,
  D4: (q) => `WITH queued AS (
  SELECT row_json ->> ${literal(q.b('eagle_id'))} AS eagle_id, count(*) AS queue_rows,
         min(${QUEUE_TIME}) AS first_queued_at, max(${QUEUE_TIME}) AS last_queued_at
    FROM ${q.boardTable('eagle_sync_queue')} queue_row
   CROSS JOIN LATERAL to_jsonb(queue_row) AS row_json
   GROUP BY 1
)
SELECT row_number() OVER (ORDER BY queued.first_queued_at, queued.eagle_id) AS queued_eagle_number,
       queued.queue_rows, queued.first_queued_at, queued.last_queued_at,
       EXISTS (SELECT 1 FROM ${q.table('eagle')} source_row
                WHERE source_row.${q.column('eagle.id')}::text = queued.eagle_id) AS source_eagle_exists,
       (SELECT to_jsonb(flat_row) ->> 'updated_at' FROM ${q.boardTable('eagle_row')} flat_row
         WHERE to_jsonb(flat_row) ->> ${literal(q.b('eagle_id'))} = queued.eagle_id) AS flat_row_updated_at,
       (SELECT count(*) FROM ${q.table('elephant')} elephant_row
         WHERE queued.eagle_id = ANY (coalesce(elephant_row.${q.column('elephant.eagleIds')}::text[], '{}'))) AS elephants_that_list_it,
       (SELECT jsonb_array_length(${jsonArray(`source_row.${q.column('eagle.elephantIds')}`)})
          FROM ${q.table('eagle')} source_row
         WHERE source_row.${q.column('eagle.id')}::text = queued.eagle_id) AS elephants_it_lists
  FROM queued
 ORDER BY 1;
`,
  D5: (q) => `SELECT routine.proname AS routine_name, pg_get_function_identity_arguments(routine.oid) AS arguments,
       position(${literal(q.b('eagle_sync_queue'))} in routine.prosrc) > 0 AS names_the_queue_table,
       position(${literal(q.b('queue_eagles'))} in routine.prosrc) > 0 AS calls_queue_eagles,
       routine.prosecdef AS is_security_definer, length(routine.prosrc) AS body_length,
       length(routine.prosrc) - length(replace(routine.prosrc, E'\\n', '')) + 1 AS body_lines, md5(routine.prosrc) AS body_md5
  FROM pg_proc routine
 WHERE routine.pronamespace = to_regnamespace('board')
   AND (position(${literal(q.b('eagle_sync_queue'))} in routine.prosrc) > 0
        OR position(${literal(q.b('queue_eagles'))} in routine.prosrc) > 0)
 ORDER BY 1, 2;
`,
  D6: (q) => `SELECT '-- routine ' || routine.proname || '(' || pg_get_function_identity_arguments(routine.oid) || ')' || E'\\n'
       || routine.prosrc AS routine_body
  FROM pg_proc routine
 WHERE routine.pronamespace = to_regnamespace('board')
   AND (position(${literal(q.b('eagle_sync_queue'))} in routine.prosrc) > 0
        OR position(${literal(q.b('queue_eagles'))} in routine.prosrc) > 0)
 ORDER BY routine.proname;
`,
  D7: () => `SELECT coalesce(current_setting('board.inline_limit', true), '(not set in this session)') AS inline_limit_setting,
       (SELECT count(*) FROM pg_db_role_setting role_setting
         CROSS JOIN LATERAL unnest(role_setting.setconfig) AS setting(entry)
         WHERE setting.entry LIKE 'board.%') AS database_or_role_settings_named_board;
`,
  D9: () => `SELECT extension.name, extension.installed_version IS NOT NULL AS is_installed, extension.default_version
  FROM pg_available_extensions extension
 WHERE extension.name IN ('pg_cron', 'pg_stat_statements', 'postgis')
 ORDER BY 1;
`,

  // ---- E: Hasura's record of applied migrations ------------------------------------------------------------------
  E3: () => `SELECT cli_state -> 'migrations' AS applied_migrations FROM hdb_catalog.hdb_version;
`,

  // ---- F: elephants and eagles ---------------------------------------------------------------------------------
  F1: (q) => `WITH ${q.sourceColumns()}
SELECT sc.herd_table, sc.herd_column, format_type(att.atttypid, att.atttypmod) AS column_type
  FROM source_column sc
  JOIN pg_namespace nsp ON nsp.nspname = sc.schema_name
  JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = sc.table_name
  JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attname = sc.column_name AND NOT att.attisdropped
 WHERE (sc.herd_table, sc.herd_column) IN (('elephant', 'eagleIds'), ('elephant', 'id'), ('eagle', 'elephantIds'), ('eagle', 'id'))
 ORDER BY 1, 2;
`,
  F2: (q) => `SELECT coalesce(jsonb_typeof(${q.column('eagle.elephantIds')}), 'SQL NULL') AS eagle_side_value_is,
       count(*) AS eagles,
       sum(jsonb_array_length(${jsonArray(q.column('eagle.elephantIds'))})) AS links_on_the_eagle_side
  FROM ${q.table('eagle')}
 GROUP BY 1
 ORDER BY 1;
`,
  F3: (q) => `SELECT count(*) AS elephants,
       count(*) FILTER (WHERE ${q.column('elephant.eagleIds')} IS NULL) AS elephants_with_a_null_list,
       coalesce(sum(cardinality(${q.column('elephant.eagleIds')})), 0) AS links_on_the_elephant_side
  FROM ${q.table('elephant')};
`,
  F4: (q) => `SELECT count(*) AS links_only_on_the_elephant,
       count(*) FILTER (WHERE source_row.${q.column('eagle.id')} IS NULL) AS of_which_the_eagle_does_not_exist,
       count(*) FILTER (WHERE source_row.${q.column('eagle.id')} IS NOT NULL) AS of_which_the_eagle_does_not_list_the_elephant
  FROM ${q.table('elephant')} elephant_row
 CROSS JOIN LATERAL unnest(elephant_row.${q.column('elephant.eagleIds')}) AS linked(eagle_id)
  LEFT JOIN ${q.table('eagle')} source_row ON source_row.${q.column('eagle.id')}::text = linked.eagle_id::text
 WHERE source_row.${q.column('eagle.id')} IS NULL
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${jsonArray(`source_row.${q.column('eagle.elephantIds')}`)}) AS listed(elephant_id)
                    WHERE listed.elephant_id = elephant_row.${q.column('elephant.id')}::text);
`,
  F5: (q) => `SELECT count(*) AS links_only_on_the_eagle,
       count(*) FILTER (WHERE elephant_row.${q.column('elephant.id')} IS NULL) AS of_which_the_elephant_does_not_exist,
       count(*) FILTER (WHERE elephant_row.${q.column('elephant.id')} IS NOT NULL) AS of_which_the_elephant_does_not_list_the_eagle
  FROM ${q.table('eagle')} source_row
 CROSS JOIN LATERAL jsonb_array_elements_text(${jsonArray(`source_row.${q.column('eagle.elephantIds')}`)}) AS linked(elephant_id)
  LEFT JOIN ${q.table('elephant')} elephant_row ON elephant_row.${q.column('elephant.id')}::text = linked.elephant_id
 WHERE elephant_row.${q.column('elephant.id')} IS NULL
    OR NOT (source_row.${q.column('eagle.id')}::text = ANY (coalesce(elephant_row.${q.column('elephant.eagleIds')}::text[], '{}')));
`,
  F6: (q) => `WITH from_elephants AS (
  SELECT linked.eagle_id::text AS eagle_id,
         array_agg(DISTINCT elephant_row.${q.column('elephant.id')}::text ORDER BY elephant_row.${q.column('elephant.id')}::text) AS elephant_ids
    FROM ${q.table('elephant')} elephant_row
   CROSS JOIN LATERAL unnest(elephant_row.${q.column('elephant.eagleIds')}) AS linked(eagle_id)
   GROUP BY 1
), from_eagles AS (
  SELECT source_row.${q.column('eagle.id')}::text AS eagle_id,
         ARRAY(SELECT DISTINCT listed.elephant_id
                 FROM jsonb_array_elements_text(${jsonArray(`source_row.${q.column('eagle.elephantIds')}`)}) AS listed(elephant_id)
                ORDER BY 1) AS elephant_ids
    FROM ${q.table('eagle')} source_row
)
SELECT count(*) AS eagles_whose_two_sides_differ,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ${q.boardTable('eagle_sync_queue')} queue_row
                                       WHERE to_jsonb(queue_row) ->> ${literal(q.b('eagle_id'))} = from_eagles.eagle_id)) AS of_which_in_the_queue_now
  FROM from_eagles
  LEFT JOIN from_elephants ON from_elephants.eagle_id = from_eagles.eagle_id
 WHERE from_eagles.elephant_ids IS DISTINCT FROM coalesce(from_elephants.elephant_ids, '{}');
`,

  // ---- G: the timeline -----------------------------------------------------------------------------------------
  G1: () => `SELECT now() AS read_at,
       pg_is_in_recovery() AS is_in_recovery,
       ('x' || substr(pg_walfile_name(pg_current_wal_insert_lsn()), 1, 8))::bit(32)::bigint AS timeline_from_the_wal_file_name,
       (SELECT timeline_id FROM pg_control_checkpoint()) AS timeline_of_the_last_checkpoint,
       (SELECT checkpoint_time FROM pg_control_checkpoint()) AS last_checkpoint_at,
       pg_postmaster_start_time() AS server_started_at,
       current_setting('server_version') AS server_version;
`,
  G2: () => `SELECT count(*) AS timeline_history_files, min(modification) AS oldest_written_at, max(modification) AS newest_written_at
  FROM pg_ls_waldir()
 WHERE name LIKE '%.history';
`,

  // ---- H: the primary, the standby, the roles ------------------------------------------------------------------
  H1: () => `SELECT name, setting, unit FROM pg_settings
 WHERE name IN ('checkpoint_timeout', 'max_wal_size', 'wal_level', 'synchronous_commit', 'max_wal_senders',
                'default_transaction_isolation', 'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout')
 ORDER BY name;
`,
  H2: () => `SELECT current_setting('synchronous_standby_names') <> '' AS synchronous_standby_names_is_set;
`,
  H3: () => `SELECT state, sync_state, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS replay_lag_bytes, replay_lag
  FROM pg_stat_replication;
`,
  H4: () => `SELECT pg_is_in_recovery() AS is_in_recovery,
       (SELECT timeline_id FROM pg_control_checkpoint()) AS timeline_of_the_last_checkpoint,
       pg_last_wal_replay_lsn()::text AS replay_lsn,
       now() AS read_at;
`,
  H5: () => `SELECT md5((SELECT system_identifier::text FROM pg_control_system())) AS system_id_md5;
`,
  H6: () => `SELECT received_tli, status FROM pg_stat_wal_receiver;
`,
  H7: () => `SELECT min_recovery_end_timeline FROM pg_control_recovery();
`,
  H8: () => `SELECT name, setting, unit FROM pg_settings
 WHERE name IN ('hot_standby', 'hot_standby_feedback', 'max_standby_streaming_delay', 'checkpoint_timeout', 'statement_timeout')
 ORDER BY name;
`,
  H9: () => `SELECT has_function_privilege('ROLE_NAME_HERE', 'pg_control_system()', 'EXECUTE') AS control_system,
       has_function_privilege('ROLE_NAME_HERE', 'pg_control_checkpoint()', 'EXECUTE') AS control_checkpoint,
       has_function_privilege('ROLE_NAME_HERE', 'pg_last_wal_replay_lsn()', 'EXECUTE') AS replay_lsn,
       has_function_privilege('ROLE_NAME_HERE', 'pg_current_snapshot()', 'EXECUTE') AS current_snapshot,
       has_function_privilege('ROLE_NAME_HERE', 'pg_current_wal_insert_lsn()', 'EXECUTE') AS insert_lsn,
       has_schema_privilege('ROLE_NAME_HERE', 'board', 'USAGE') AS board_schema;
`,

  // ---- I: the existing service's database user -----------------------------------------------------------------
  I3: (q) => `WITH ${q.sourceTables()},
checked(object, privilege, is_granted) AS (
  SELECT 'schema board', 'USAGE', has_schema_privilege('ROLE_NAME_HERE', 'board', 'USAGE')
  UNION ALL
  SELECT 'function ' || routine.signature, 'EXECUTE',
         has_function_privilege('ROLE_NAME_HERE', to_regprocedure(routine.signature), 'EXECUTE')
    FROM (VALUES (${literal(`board.${q.b('sync_queued_eagles')}(integer)`)}),
                 (${literal(`board.${q.b('delete_expired_change_log_rows')}(integer,interval)`)})) AS routine(signature)
  UNION ALL
  SELECT 'board table ' || board_table.name, wanted.privilege,
         has_table_privilege('ROLE_NAME_HERE', to_regclass('board.' || board_table.name), wanted.privilege)
    FROM (VALUES (${literal(q.b('eagle_row'))}), (${literal(q.b('change_log'))}), (${literal(q.b('eagle_sync_queue'))})) AS board_table(name)
   CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS wanted(privilege)
  UNION ALL
  SELECT 'source table ' || st.herd_table, 'SELECT',
         has_table_privilege('ROLE_NAME_HERE', to_regclass(format('%I.%I', st.schema_name, st.table_name)), 'SELECT')
    FROM source_table st
)
SELECT object, privilege, coalesce(is_granted::text, 'THE OBJECT DOES NOT EXIST') AS is_granted
  FROM checked
 ORDER BY 1, 2;
`,
  I4: (q) => `WITH ${q.sourceTables()}
SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = 'ROLE_NAME_HERE') AS role_is_superuser,
       (SELECT count(*) FROM pg_roles WHERE rolname = 'ROLE_NAME_HERE') AS roles_with_this_name,
       pg_has_role('ROLE_NAME_HERE', (SELECT nspowner FROM pg_namespace WHERE nspname = 'board'), 'USAGE') AS role_may_act_as_owner_of_schema_board,
       (SELECT count(DISTINCT routine.proowner) FROM pg_proc routine WHERE routine.pronamespace = to_regnamespace('board')) AS distinct_owners_of_board_routines,
       (SELECT count(*) FROM source_table st
          JOIN pg_namespace nsp ON nsp.nspname = st.schema_name
          JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = st.table_name
         WHERE pg_has_role('ROLE_NAME_HERE', rel.relowner, 'USAGE')) AS source_tables_the_role_may_act_as_owner_of,
       (SELECT count(*) FROM source_table) AS source_tables_in_the_names_file;
`,

  // ---- J: Hasura in the database -------------------------------------------------------------------------------
  J9: (q) => `WITH ${q.sourceTables()}
SELECT st.herd_table,
       count(trg.oid) FILTER (WHERE function_schema.nspname = 'board') AS board_triggers,
       count(trg.oid) FILTER (WHERE trg.tgname LIKE 'notify\\_hasura\\_%') AS hasura_event_triggers,
       count(trg.oid) FILTER (WHERE function_schema.nspname <> 'board' AND trg.tgname NOT LIKE 'notify\\_hasura\\_%') AS other_triggers,
       count(trg.oid) FILTER (WHERE function_schema.nspname <> 'board' AND (trg.tgtype & 1) = 1) AS of_the_others_row_level
  FROM source_table st
  JOIN pg_namespace nsp ON nsp.nspname = st.schema_name
  JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = st.table_name
  LEFT JOIN pg_trigger trg ON trg.tgrelid = rel.oid AND NOT trg.tgisinternal
  LEFT JOIN pg_proc trigger_function ON trigger_function.oid = trg.tgfoid
  LEFT JOIN pg_namespace function_schema ON function_schema.oid = trigger_function.pronamespace
 GROUP BY st.herd_table
 ORDER BY 1;
`,

  // ---- K: how the source tables are written --------------------------------------------------------------------
  K1: () => `SELECT (SELECT count(*) FROM pg_subscription) AS subscriptions_on_this_server,
       (SELECT count(*) FROM pg_subscription subscription
          JOIN pg_database db ON db.oid = subscription.subdbid
         WHERE db.datname = current_database()) AS subscriptions_in_this_database,
       (SELECT count(*) FROM pg_publication) AS publications_in_this_database,
       current_setting('wal_level') AS wal_level,
       current_setting('session_replication_role') AS session_replication_role;
`,
  K2: (q) => `WITH ${q.sourceTables()}
SELECT st.herd_table,
       (SELECT count(*) FROM pg_subscription_rel subscribed WHERE subscribed.srrelid = rel.oid) AS subscriptions_that_write_it,
       (SELECT count(*) FROM pg_publication_tables published
         WHERE published.schemaname = st.schema_name AND published.tablename = st.table_name) AS publications_that_read_it
  FROM source_table st
  JOIN pg_namespace nsp ON nsp.nspname = st.schema_name
  JOIN pg_class rel ON rel.relnamespace = nsp.oid AND rel.relname = st.table_name
 ORDER BY 1;
`,
  K3: (q) => `WITH ${q.sourceTables()}
SELECT st.herd_table, stats.n_live_tup AS live_rows, stats.n_tup_ins AS inserted, stats.n_tup_upd AS updated,
       stats.n_tup_del AS deleted,
       (SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()) AS counted_since
  FROM source_table st
  LEFT JOIN pg_stat_user_tables stats ON stats.schemaname = st.schema_name AND stats.relname = st.table_name
 ORDER BY 1;
`,

  // ---- M: what else uses the Board -----------------------------------------------------------------------------
  M1: () => `SELECT count(DISTINCT dependent.oid) AS views_outside_board_that_read_it
  FROM pg_depend dependency
  JOIN pg_rewrite view_rule ON view_rule.oid = dependency.objid AND dependency.classid = 'pg_rewrite'::regclass
  JOIN pg_class dependent ON dependent.oid = view_rule.ev_class
  JOIN pg_class board_relation ON board_relation.oid = dependency.refobjid AND dependency.refclassid = 'pg_class'::regclass
 WHERE board_relation.relnamespace = to_regnamespace('board')
   AND dependent.relnamespace <> to_regnamespace('board');
`,
  M2: () => `SELECT count(*) AS routines_outside_board_whose_body_names_it
  FROM pg_proc routine
  JOIN pg_namespace nsp ON nsp.oid = routine.pronamespace
 WHERE nsp.nspname NOT IN ('board', 'pg_catalog', 'information_schema')
   AND routine.prokind IN ('f', 'p')
   AND routine.prosrc ~ '\\mboard\\.[a-z_]+';
`,
  M3: () => `SELECT rel.relname AS relation_name, rel.relkind AS kind,
       coalesce(cardinality(rel.relacl), 0) AS grant_entries,
       pg_has_role(current_user, rel.relowner, 'USAGE') AS the_user_of_this_session_may_act_as_owner
  FROM pg_class rel
 WHERE rel.relnamespace = to_regnamespace('board') AND rel.relkind IN ('r', 'v')
 ORDER BY 2, 1;
`,
  M4: () => `SELECT stats.relname AS table_name, stats.seq_scan, stats.idx_scan, stats.n_tup_ins AS inserted,
       stats.n_tup_upd AS updated, stats.n_tup_del AS deleted, stats.last_autovacuum, stats.last_autoanalyze,
       (SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()) AS counted_since
  FROM pg_stat_user_tables stats
 WHERE stats.schemaname = 'board'
 ORDER BY 1;
`,

  // ---- N: what the triggers cost -------------------------------------------------------------------------------
  N1: () => `SHOW track_functions;
`,
  N2: () => `SELECT stats.funcname AS routine_name, stats.calls, round(stats.total_time::numeric, 1) AS total_ms,
       round(stats.self_time::numeric, 1) AS self_ms,
       CASE WHEN stats.calls > 0 THEN round((stats.total_time / stats.calls)::numeric, 3) END AS ms_per_call
  FROM pg_stat_user_functions stats
 WHERE stats.schemaname = 'board'
 ORDER BY stats.total_time DESC;
`,
};

// The keys a query cannot be written without. With one of them missing, the query is not written at all.
function renderAll(model) {
  const q = context(model);
  const written = {};
  const notWritten = {};
  for (const [id, build] of Object.entries(QUERIES)) {
    try {
      const sql = build(q);
      if (/undefined|\[object |\{\{/.test(sql)) throw new Error(`kit defect: query ${id} holds a value that was not filled in`);
      const statements = sql.trim().replace(/;$/, '');
      if (statements.includes(';') || !/^(WITH|SELECT|SHOW)\b/.test(statements)) throw new Error(`kit defect: query ${id} is not one SELECT or SHOW`);
      if (/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|REFRESH|LOCK|CALL|GRANT|REVOKE|COPY|VACUUM|ANALYZE)\s/.test(statements)) {
        throw new Error(`kit defect: query ${id} holds a word of a writing statement`);
      }
      written[id] = `-- Board analysis, query ${id}. Read-only. Run it exactly as it is.\n` + sql;
    } catch (error) {
      if (!(error instanceof MissingKey)) throw error;
      notWritten[id] = error.message;
    }
  }
  return { written, notWritten };
}

// The questions of ANALYSIS.md: "A1. ..." is a question, "A2. [SQL] ..." a question with a query of this tool.
function questions() {
  const found = [];
  for (const line of readFileSync(join(kitFolder, 'ANALYSIS.md'), 'utf8').split('\r').join('').split('\n')) {
    const match = /^([A-Z]\d+)\. (\[SQL\] )?(.*)$/.exec(line);
    if (match) found.push({ id: match[1], hasQuery: Boolean(match[2]), text: match[3] });
  }
  const withQuery = found.filter((question) => question.hasQuery).map((question) => question.id).sort().join();
  if (withQuery !== Object.keys(QUERIES).sort().join()) {
    throw new Error('kit defect: the questions marked [SQL] in ANALYSIS.md are not exactly the queries of this tool');
  }
  if (new Set(found.map((question) => question.id)).size !== found.length) throw new Error('kit defect: a question id is used twice');
  return found;
}

function namesReport(model) {
  const { report } = model;
  const list = (items) => (items.length ? items.map((item) => `- \`${item}\``).join('\n') : '- none');
  return `# Names report

Written by render-analysis.mjs from the names file. It holds herd names only and may be copied into the answer file.
It reports. It changes nothing, and nothing in it is a request to change a name.

The key used for the renamed moose column: ${report.blockedKey ? `\`${report.blockedKey}\`` : 'NEITHER moose.isBlocked NOR moose.isPrevented IS IN THE FILE'}

Tables the current kit reads and the names file does not hold at all:

${list(report.missingTables)}

Tables the names file gives as null (absent in this repository):

${list(report.absentTables)}

Columns the current kit reads and the names file does not hold at all:

${list(report.missingColumns)}

Columns the names file gives as null (absent in this repository):

${list(report.nullColumns)}

Columns the names file gives as a path inside a JSON document:

${list(report.jsonPathColumns)}

Tables in the names file that the current kit does not know:

${list(report.unknownTables)}

Columns in the names file that the current kit does not know:

${list(report.unknownColumns)}

Board words this repository renamed (the herd word only): ${Object.keys(model.words).length ? Object.keys(model.words).map((word) => `\`${word}\``).join(', ') : 'none'}

Board identifiers this repository renamed (the herd identifier only): ${Object.keys(model.identifiers).length ? Object.keys(model.identifiers).map((name) => `\`${name}\``).join(', ') : 'none'}
`;
}

function skeleton(questionList, notWritten) {
  return `# Board analysis: answers

Date:
Environment (for example INT; not the host, not the database name):
Commit of this repository (git rev-parse HEAD):
Database user of the queries, by its purpose (not its name):

${questionList.map((question) => `## ${question.id}

Status:
Answer:
Evidence:${notWritten[question.id] ? `\nNOT RENDERED: the names file has no name for \`${notWritten[question.id]}\`.` : ''}
Notes:
`).join('\n')}
## Not answered

| Id | Status | What is needed |
|---|---|---|

Checked: no real names.
How it was checked:
`;
}

// ---------------------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------------------
const [, , firstArgument, outputFolder] = process.argv;

if (firstArgument === '--self-test') {
  const model = selfTestModel();
  const real = realNames(model);
  const { written, notWritten } = renderAll(model);
  const questionList = questions();
  const problems = [];
  if (Object.keys(notWritten).length) problems.push('queries not written: ' + Object.keys(notWritten).join(' '));
  for (const [id, sql] of Object.entries(written)) {
    const masked = mask(sql, real);
    const left = leaks(masked, real);
    if (left.length) problems.push(`query ${id}: a real name survives masking: ${left[0].name}`);
    if (mask(masked, real) !== masked) problems.push(`query ${id}: masking twice changes the text`);
    if (leaks(sql, real).length === 0 && /"Qz|'Qz|qzbird/.test(sql)) problems.push(`query ${id}: a real name was not detected`);
  }
  for (const text of [namesReport(model), skeleton(questionList, {})]) {
    if (leaks(text, real).length) problems.push('a file meant for the answer file holds a real name');
  }
  const partial = selfTestModel();
  delete partial.tables.elephant;
  if (!('F4' in renderAll(partial).notWritten)) problems.push('a query with a missing name was written anyway');
  if (problems.length) { console.error('SELF-TEST FAILED\n  - ' + problems.join('\n  - ')); process.exit(1); }
  console.log(`SELF-TEST PASSED: ${Object.keys(written).length} queries, ${questionList.length} questions, ${real.names.length} real names masked`);
  process.exit(0);
}

if (!firstArgument || !outputFolder) stop('usage: node render-analysis.mjs <names.json> <output folder>');
const model = readNamesFile(firstArgument);
const { written, notWritten } = renderAll(model);
const questionList = questions();

rmSync(join(outputFolder, 'run'), { recursive: true, force: true });
mkdirSync(join(outputFolder, 'run'), { recursive: true });
for (const [id, sql] of Object.entries(written)) writeFileSync(join(outputFolder, 'run', `${id}.sql`), sql);
writeFileSync(join(outputFolder, 'NAMES_REPORT.md'), namesReport(model));
writeFileSync(join(outputFolder, 'answers-skeleton.md'), skeleton(questionList, notWritten));

console.log(`Wrote ${Object.keys(written).length} queries to ${join(outputFolder, 'run')}`);
console.log(`Wrote ${join(outputFolder, 'NAMES_REPORT.md')} and ${join(outputFolder, 'answers-skeleton.md')}`);
if (Object.keys(notWritten).length) {
  console.log('\nNOT WRITTEN, because the names file has no name for a key the query needs:');
  for (const [id, key] of Object.entries(notWritten)) console.log(`  ${id}: ${key}`);
  console.log('\nSTOP: report these to the owner and wait. Do not write these queries yourself and do not add a name.');
  process.exit(2);
}
