// Writes the Board migrations for one database from the templates and one names file.
//
//   node render.mjs <names.json> <output folder>
//
// The templates hold the reviewed SQL. The only thing this tool changes is names: each {{placeholder}} becomes the
// actual schema, table or column name from the names file. It refuses to write anything when a name is missing,
// and it never edits SQL by any other rule than the rules written above render() below.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const kitFolder = dirname(fileURLToPath(import.meta.url));

// Apply order. The folder of each migration is "<version>_<name>".
const MIGRATIONS = [
  'board_schema',                          // the schema
  'board_tables',                          // flat rows, change log, queue
  'board_indexes',                         // indexes of the change log and the queue
  'board_source_indexes',                  // the indexes the Board needs on the source tables
  'board_row_sync',                        // computes and writes flat rows
  'board_sync_queue',                      // sync at once or queue; the sync queue drain's functions
  'board_source_lookups',                  // from a changed source row to the eagles it belongs to
  'board_entity_trigger_functions',        // eagle, moose, essence, otter, fox, owl, boar, badger
  'board_membership_trigger_functions',    // wolf, hawk, elephant, hornet, policy, score
  'board_notification_trigger_functions',  // preset, names, filter options: change log only
  'board_source_triggers',                 // puts the triggers on the source tables
  'board_maintenance',                     // rebuild, change-log cleanup
  'board_initial_build',                   // fills the flat table
  'board_finish_build',                    // indexes the flat table
];

// Every source column the Board reads, and the type family the SQL relies on. "any" columns are only compared.
const SOURCE_COLUMNS = {
  eagle: {
    id: 'id', featherCode: 'text', mooseId: 'text', foxId: 'text', otterId: 'text',
    elephantIds: 'jsonb', hornetIds: 'jsonb', attackableIds: 'text[]',
    isGrazing: 'boolean', isAlternative: 'boolean', isTimeCritical: 'boolean',
    trailStepNumber: 'text', groveRank: 'integer', reserveRank: 'integer', latestEventAt: 'timestamp',
    trailStep: 'text', roleAndStep: 'text', tetherStatus: 'text', tangleReason: 'text', clan: 'text',
    chosenWolvesStatus: 'text', fang: 'text', tangle: 'text', huntStatus: 'text',
    approvalA: 'text', approvalB: 'text', approvalC: 'text', method: 'text', coordinationStatus: 'text',
    remark: 'text', pelt: 'any', reducedEntity: 'any', connectedPlans: 'any', linkStatus: 'any',
  },
  moose: {
    id: 'id', meadow: 'text', biteCause: 'text', code: 'text', hasPartner: 'boolean', isPrevented: 'boolean or text',
    location: 'geometry', pelt: 'any', isRestricted: 'any', essenceId: 'text', name: 'any',
  },
  mooseEssence: { id: 'id', name: 'any' },
  otter: { id: 'id', name: 'text' },
  fox: { id: 'id', denId: 'text', name: 'text', number: 'any', owlCall: 'text', owlId: 'text', boarId: 'text' },
  owl: { id: 'id', name: 'any', number: 'any' },
  boar: { id: 'id', name: 'text', number: 'any' },
  wolf: { id: 'id', name: 'text', preyIds: 'text[]', hawkIds: 'text[]' },
  hawk: { id: 'id', name: 'text' },
  elephant: { id: 'id', callSign: 'text', eagleIds: 'text[]' },
  hornet: { id: 'id', trumpet: 'text' },
  preset: { id: 'id', foxIds: 'any', owlIds: 'any', boarIds: 'any' },
  eaglePolicy: { id: 'id', eagleId: 'text' },
  eagleScore: { id: 'id', eagleId: 'text', campaignId: 'integer' },
  badger: { id: 'id', ref: 'text', pelt: 'any', name: 'any' },
};

// Values the source may keep inside a JSON document instead of in a column of its own. In the names file such a
// key is either a column name or { "jsonColumn": "<column>", "path": ["<key>", ...] }.
const JSON_PATH_COLUMNS = ['moose.name', 'badger.name'];

// Array columns the SQL compares with an array it builds. PostgreSQL does not compare text[] with varchar[], so the
// names file states which of the two each column is ("arrayTypes" of its table) and the preflight verifies it.
const ARRAY_COLUMNS = ['eagle.attackableIds', 'wolf.preyIds', 'wolf.hawkIds', 'elephant.eagleIds'];
const ARRAY_TYPES = { 'varchar[]': '_varchar', 'text[]': '_text' };
const arrayTypeOf = (names, key) => {
  const [table, columnName] = key.split('.');
  return names.source?.[table]?.arrayTypes?.[columnName];
};

// PostgreSQL type names (pg_type.typname) accepted for each family.
const TYPE_FAMILIES = {
  id: ['varchar', 'text'],
  text: ['varchar', 'text', 'bpchar'],
  'text[]': ['_varchar', '_text'],
  jsonb: ['jsonb'],
  boolean: ['bool'],
  'boolean or text': ['bool', 'varchar', 'text'],
  integer: ['int2', 'int4'],
  timestamp: ['timestamptz', 'timestamp', 'date', 'varchar', 'text'],
  geometry: ['geometry'],
};

// One trigger function serves both tables of a pair, so these columns must have the same name in both.
const SAME_NAME = [
  ['owl.id', 'boar.id'], ['owl.name', 'boar.name'], ['owl.number', 'boar.number'],
  ['wolf.id', 'hawk.id'], ['wolf.name', 'hawk.name'],
];

// A table that may not exist in the actual schema. Its parts of the SQL are marked "--#if <table>" in the templates.
const OPTIONAL_TABLES = ['mooseEssence'];

// The words of the reference vocabulary that may be replaced inside Board identifiers and change-log keys.
const BOARD_WORDS = [
  'eagle', 'eagles', 'moose', 'fox', 'owl', 'boar', 'otter', 'wolf', 'wolves', 'hawk', 'hawks', 'elephant',
  'elephants', 'hornet', 'hornets', 'badger', 'preset', 'essence', 'den', 'feather', 'prey', 'trumpet', 'trumpets',
];

// What the documents have to name in this repository: the Hasura database the migrations belong to, the path of the
// maintenance timer file in the replicator, and the configuration switch that starts the timer.
const REPOSITORY_KEYS = ['hasuraDatabase', 'maintenanceTimerFile', 'maintenanceTimerSwitch'];

const fail = (message) => {
  console.error('\nRENDER FAILED: ' + message + '\nNothing was written. Fix the names file and run again.\n');
  process.exit(1);
};

// ---------------------------------------------------------------------------------------------------------------
// Names file
// ---------------------------------------------------------------------------------------------------------------
function readNames(file) {
  if (!file || !existsSync(file)) fail('names file not found: ' + file);
  const names = JSON.parse(readFileSync(file, 'utf8'));
  const problems = [];
  const plainName = /^[A-Za-z_][A-Za-z0-9_$]*$/;
  const checkName = (key, value) => {
    if (typeof value !== 'string' || value === '') problems.push(`${key}: no name given`);
    else if (!plainName.test(value)) problems.push(`${key}: "${value}" is not a plain identifier`);
  };

  if (!Number.isInteger(names.firstMigrationVersion) || String(names.firstMigrationVersion).length !== 13) {
    problems.push('firstMigrationVersion: give a 13-digit number above the highest existing migration version');
  }
  for (const key of REPOSITORY_KEYS) {
    if (typeof names[key] !== 'string' || names[key].trim() === '') problems.push(`${key}: no value given`);
  }
  for (const [table, columns] of Object.entries(SOURCE_COLUMNS)) {
    const entry = names.source?.[table];
    if (entry === null && OPTIONAL_TABLES.includes(table)) continue;
    if (entry === null || entry === undefined) { problems.push(`source.${table}: missing`); continue; }
    checkName(`source.${table}.schema`, entry.schema);
    checkName(`source.${table}.table`, entry.table);
    for (const columnName of Object.keys(columns)) {
      const value = entry.columns?.[columnName];
      if (value === null) continue; // decided in render(): allowed only where the Board can do without the column
      if (typeof value === 'object') {
        const key = `source.${table}.columns.${columnName}`;
        if (!JSON_PATH_COLUMNS.includes(`${table}.${columnName}`)) {
          problems.push(`${key}: must be a column name, not a JSON path`);
          continue;
        }
        checkName(`${key}.jsonColumn`, value.jsonColumn);
        const pathIsValid = Array.isArray(value.path) && value.path.length > 0
          && value.path.every((part) => typeof part === 'string' && /^[A-Za-z0-9_]+$/.test(part));
        if (!pathIsValid) problems.push(`${key}.path: give the keys that lead to the value, for example ["details", "name"]`);
        continue;
      }
      checkName(`source.${table}.columns.${columnName}`, value);
    }
    for (const columnName of Object.keys(entry.columns ?? {})) {
      if (!(columnName in columns)) problems.push(`source.${table}.columns.${columnName}: not a column the Board reads`);
    }
    const arrayColumns = ARRAY_COLUMNS.filter((key) => key.startsWith(table + '.')).map((key) => key.split('.')[1]);
    for (const columnName of arrayColumns) {
      if (!(entry.arrayTypes?.[columnName] in ARRAY_TYPES)) {
        problems.push(`source.${table}.arrayTypes.${columnName}: write "varchar[]" or "text[]", as the catalog shows the column`);
      }
    }
    for (const columnName of Object.keys(entry.arrayTypes ?? {})) {
      if (!arrayColumns.includes(columnName)) problems.push(`source.${table}.arrayTypes.${columnName}: not an array column the Board asks the type of`);
    }
  }
  for (const table of Object.keys(names.source ?? {})) {
    if (!(table in SOURCE_COLUMNS)) problems.push(`source.${table}: not a table the Board reads`);
  }
  for (const [first, second] of SAME_NAME) {
    const [a, b] = [first, second].map((key) => lookup(names, key, true));
    if ((a === undefined) !== (b === undefined)) {
      problems.push(`${first} and ${second}: one trigger function reads both tables, so give both or give both as ` +
                    'null. Stop and report this to the owner.');
    }
    if (a !== undefined && b !== undefined && a !== b) {
      problems.push(`${first} is "${a}" but ${second} is "${b}": one trigger function reads both tables, so the two ` +
                    'columns must have the same name. Stop and report this to the owner.');
    }
  }
  const boardName = /^[a-z][a-z0-9_]*$/;
  for (const [word, replacement] of Object.entries(names.board?.words ?? {})) {
    if (!BOARD_WORDS.includes(word)) problems.push(`board.words.${word}: not a replaceable word`);
    if (!boardName.test(replacement)) problems.push(`board.words.${word}: "${replacement}" must be lower case letters, digits and _`);
  }
  for (const [identifier, replacement] of Object.entries(names.board?.identifiers ?? {})) {
    if (!boardName.test(identifier)) problems.push(`board.identifiers.${identifier}: must be a lower-case identifier`);
    if (!boardName.test(replacement)) problems.push(`board.identifiers.${identifier}: "${replacement}" must be lower case letters, digits and _`);
  }
  if (problems.length) fail('the names file is incomplete or wrong:\n  - ' + problems.join('\n  - '));
  return names;
}

// "eagle" -> table name, "eagle@schema" -> schema name, "eagle.featherCode" -> column name.
function lookup(names, key, quiet = false) {
  const [, table, kind, columnName] = /^(\w+)(@schema|\.(\w+))?$/.exec(key) ?? [];
  const entry = names.source?.[table];
  if (!table || !(table in SOURCE_COLUMNS)) { if (quiet) return undefined; fail('unknown placeholder {{' + key + '}}'); }
  if (!entry) return undefined;
  if (kind === '@schema') return entry.schema;
  if (!kind) return entry.table;
  if (!(columnName in SOURCE_COLUMNS[table])) { if (quiet) return undefined; fail('unknown placeholder {{' + key + '}}'); }
  return entry.columns?.[columnName] ?? undefined;
}

const quoteIdentifier = (name) => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name}"`);

// ---------------------------------------------------------------------------------------------------------------
// The rendering rules (1 to 4, marked in render() and substitute())
// ---------------------------------------------------------------------------------------------------------------
// {{name}} is the bare name, {{i:name}} the name as an identifier, and {{x:alias:table.column}} the value of that
// column in the row called alias: alias."column", or (alias."jsonColumn" #>> '{path}') for a JSON path.
const PLACEHOLDER = /\{\{(?:(i:)|x:([a-z_]+):)?([A-Za-z]+(?:\.[A-Za-z]+|@schema)?)\}\}/g;
const COMPARISON_LINE = /^\s*OR \S+ IS DISTINCT FROM \S+\s*$/;
const TYPE_PLACEHOLDER = /\{\{t:([A-Za-z]+\.[A-Za-z]+)\}\}/g;
const TYPE_MARK = '\u0001'; // keeps a type name out of the Board-word renaming until the text is finished

function render(template, names, fileLabel, notes) {
  // Rule 1: a part marked "--#if <table>" is kept only when that table exists in the actual schema; the part
  // between "--#else" and "--#end" is kept only when it does not.
  const lines = [];
  let skipping = false;
  let tableAbsent = false;
  for (const line of template.split('\n')) {
    const opening = /^--#if (\w+)$/.exec(line);
    if (opening) {
      if (!OPTIONAL_TABLES.includes(opening[1])) fail(`${fileLabel}: unknown optional part ${opening[1]}`);
      tableAbsent = names.source[opening[1]] === null;
      skipping = tableAbsent;
      if (tableAbsent) notes.add(`${opening[1]}: table absent, its trigger function, trigger, index requirement and comparisons were left out`);
      continue;
    }
    if (line === '--#else') { skipping = !tableAbsent; continue; }
    if (line === '--#end') { skipping = false; tableAbsent = false; continue; }
    if (!skipping) lines.push(line);
  }

  // Rule 2: a column given as null is left out where the whole line is one "OR old IS DISTINCT FROM new", and
  // becomes NULL where the line is a value written as {{x:...}}. Anywhere else the Board cannot work without it.
  const kept = [];
  for (const line of lines) {
    const absentMatches = [...line.matchAll(PLACEHOLDER)]
      .filter((match) => match[3].includes('.') && lookup(names, match[3]) === undefined);
    const absent = absentMatches.map((match) => match[3]);
    if (absent.length === 0) { kept.push(line); continue; }
    if (!COMPARISON_LINE.test(line) && absentMatches.every((match) => match[2])) {
      notes.add(`${absent[0]}: column absent, the SQL reads NULL in its place: a change to it is never reported`);
      kept.push(line);
      continue;
    }
    if (!COMPARISON_LINE.test(line)) {
      fail(`${fileLabel}: column ${absent[0]} is given as null, but the Board cannot work without it.\n` +
           `  The line that needs it:  ${line.trim()}\n  Stop and report this to the owner.`);
    }
    notes.add(`${absent[0]}: column absent, its comparison line was left out of ${fileLabel}`);
  }

  // Rule 3: Board identifiers and key prefixes take the words chosen in the names file (none by default).
  // Rule 4: every placeholder becomes the actual name; {{i:...}} is written as an identifier, quoted when needed.
  // Rule 5: {{t:table.column}} becomes the array type the names file states for that column.
  const typed = kept.join('\n').replace(TYPE_PLACEHOLDER, (placeholder, key) => {
    if (!ARRAY_COLUMNS.includes(key)) fail(`${fileLabel}: unknown array column ${placeholder}`);
    return TYPE_MARK + Object.keys(ARRAY_TYPES).indexOf(arrayTypeOf(names, key)) + TYPE_MARK;
  });
  return substitute(typed, names).replace(new RegExp(TYPE_MARK + '(\\d)' + TYPE_MARK, 'g'),
                                          (mark, index) => Object.keys(ARRAY_TYPES)[Number(index)]);
}

function substitute(text, names) {
  let result = '';
  let position = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    result += renameBoardWords(text.slice(position, match.index), names);
    const name = lookup(names, match[3]);
    if (match[2]) result += valueExpression(renameBoardWords(match[2], names), name);
    else if (name === undefined) fail('no name for {{' + match[3] + '}}');
    else if (typeof name === 'object') fail('{{' + match[3] + '}} is given as a JSON path, but this place needs a column of its own');
    else result += match[1] ? quoteIdentifier(name) : name;
    position = match.index + match[0].length;
  }
  return result + renameBoardWords(text.slice(position), names);
}

// The value of a source column in the row called alias. An absent column is NULL.
function valueExpression(alias, name) {
  if (name === undefined) return 'NULL';
  if (typeof name === 'string') return `${alias}.${quoteIdentifier(name)}`;
  return `(${alias}.${quoteIdentifier(name.jsonColumn)} #>> '{${name.path.join(',')}}')`;
}

function renameBoardWords(text, names) {
  const words = names.board?.words ?? {};
  const identifiers = names.board?.identifiers ?? {};
  if (Object.keys(words).length === 0 && Object.keys(identifiers).length === 0) return text;
  return text.replace(/(?<![A-Za-z0-9_$%])[a-z][a-z0-9_]*(?![A-Za-z0-9_$])/g, (identifier) => renameBoardIdentifier(identifier, words, identifiers));
}

function renameBoardIdentifier(identifier, words, identifiers) {
  if (identifier in identifiers) return identifiers[identifier];
  return identifier.split('_').map((part) => words[part] ?? part).join('_');
}

// Two different Board identifiers must not end up with the same name.
function checkBoardCollisions(templates, names) {
  const words = names.board?.words ?? {};
  const identifiers = names.board?.identifiers ?? {};
  if (Object.keys(words).length === 0 && Object.keys(identifiers).length === 0) return;
  const renamed = new Map();
  for (const text of templates) {
    // Comments are prose: a word there is not an identifier and cannot collide with one.
    for (const piece of text.replace(/--.*$/gm, ' ').replace(TYPE_PLACEHOLDER, ' ').replace(PLACEHOLDER, (placeholder, _identifier, alias) => ` ${alias ?? ''} `).match(/(?<![A-Za-z0-9_$%])[a-z][a-z0-9_]*(?![A-Za-z0-9_$])/g) ?? []) {
      const target = renameBoardIdentifier(piece, words, identifiers);
      if (renamed.has(target) && renamed.get(target) !== piece) {
        fail(`board names: "${renamed.get(target)}" and "${piece}" would both become "${target}"`);
      }
      renamed.set(target, piece);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Checks to run before and after the install, written for the actual names
// ---------------------------------------------------------------------------------------------------------------
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;

function preflightSql(names) {
  const present = Object.keys(SOURCE_COLUMNS).filter((table) => names.source[table] !== null);
  const table = (key) => `${quoteIdentifier(names.source[key].schema)}.${quoteIdentifier(names.source[key].table)}`;
  const col = (key, columnName) => quoteIdentifier(names.source[key].columns[columnName]);

  const columnRows = present.flatMap((key) => Object.entries(SOURCE_COLUMNS[key])
    .filter(([columnName]) => names.source[key].columns[columnName] !== null)
    .map(([columnName, declaredFamily]) => {
      const given = names.source[key].columns[columnName];
      const statedArrayType = arrayTypeOf(names, `${key}.${columnName}`);
      const family = typeof given === 'object' ? 'jsonb' : (statedArrayType ?? declaredFamily);
      const acceptedTypes = statedArrayType ? [ARRAY_TYPES[statedArrayType]] : TYPE_FAMILIES[family];
      const accepted = family === 'any' ? 'NULL' : `ARRAY[${acceptedTypes.map(literal).join(', ')}]`;
      return `    (${literal(names.source[key].schema)}, ${literal(names.source[key].table)}, ` +
             `${literal(typeof given === 'object' ? given.jsonColumn : given)}, ${literal(family)}, ${accepted})`;
    }));
  const tableRows = present.map((key) => `    (${literal(names.source[key].schema)}, ${literal(names.source[key].table)})`);

  const unique = (key, columnName) => `
SELECT 'STOP', 'duplicate values', ${literal(table(key) + '.' + col(key, columnName))},
       count(*) || ' values occur more than once; the Board joins on this column and needs it unique'
  FROM (SELECT 1 FROM ${table(key)} WHERE ${col(key, columnName)} IS NOT NULL
         GROUP BY ${col(key, columnName)} HAVING count(*) > 1) duplicates
HAVING count(*) > 0`;
  const notNull = (columnName) => `
SELECT 'STOP', 'NULL values', ${literal(table('eagle') + '.' + col('eagle', columnName))},
       count(*) || ' rows are NULL; the flat column is NOT NULL'
  FROM ${table('eagle')} WHERE ${col('eagle', columnName)} IS NULL
HAVING count(*) > 0`;

  return `-- Board check before the install. Read-only. Run it with the database user that Hasura uses.
-- Both queries must return no rows. Every returned row names what stops the install.
WITH expected_column(source_schema, source_table, source_column, type_family, accepted_types) AS (VALUES
${columnRows.join(',\n')}
), expected_table(source_schema, source_table) AS (VALUES
${tableRows.join(',\n')}
), found_table AS (
  SELECT expected_table.*, source_relation.oid AS relation_oid, source_relation.relkind, source_relation.relowner
    FROM expected_table
    LEFT JOIN pg_namespace source_namespace ON source_namespace.nspname = expected_table.source_schema
    LEFT JOIN pg_class source_relation
           ON source_relation.relnamespace = source_namespace.oid AND source_relation.relname = expected_table.source_table
)
SELECT 'STOP' AS level, 'PostgreSQL version' AS check_name, current_setting('server_version') AS object,
       'the Board needs PostgreSQL 14 or newer' AS problem
 WHERE current_setting('server_version_num')::int < 140000
UNION ALL
SELECT 'STOP', 'PostGIS', coalesce((SELECT extension_schema.nspname FROM pg_extension extension
                                      JOIN pg_namespace extension_schema ON extension_schema.oid = extension.extnamespace
                                     WHERE extension.extname = 'postgis'), 'not installed'),
       'the Board calls public.ST_AsEWKB: PostGIS must be installed in schema public'
 WHERE NOT EXISTS (SELECT 1 FROM pg_extension extension
                     JOIN pg_namespace extension_schema ON extension_schema.oid = extension.extnamespace
                    WHERE extension.extname = 'postgis' AND extension_schema.nspname = 'public')
UNION ALL
SELECT 'STOP', 'transaction isolation', current_setting('default_transaction_isolation'),
       'the Board must run under read committed'
 WHERE current_setting('default_transaction_isolation') <> 'read committed'
UNION ALL
SELECT 'STOP', 'source table', source_schema || '.' || source_table,
       CASE WHEN relation_oid IS NULL THEN 'does not exist: the name in the names file is wrong'
            WHEN relkind <> 'r' THEN 'is not an ordinary table (relkind ' || relkind || '): a trigger cannot be put on it. '
                                     || 'If it is a view or materialized view, the names file must name its base table'
            ELSE 'user ' || current_user || ' does not own it: creating triggers ENABLE ALWAYS and indexes needs the owner' END
  FROM found_table
 WHERE relation_oid IS NULL OR relkind <> 'r'
    OR NOT (pg_has_role(current_user, relowner, 'USAGE')
            OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user))
UNION ALL
SELECT 'STOP', 'source column', expected_column.source_schema || '.' || expected_column.source_table || '.' || expected_column.source_column,
       CASE WHEN source_column.attnum IS NULL THEN 'does not exist: the name in the names file is wrong, or the column is absent'
            WHEN column_type.typname IN ('json', '_json', 'xml', '_xml')
              THEN 'has type ' || format_type(source_column.atttypid, source_column.atttypmod)
                   || ': PostgreSQL cannot compare two values of this type, so a change cannot be detected. The Board needs jsonb here'
            ELSE 'has type ' || format_type(source_column.atttypid, source_column.atttypmod) || ' but the names file and the Board expect ' || expected_column.type_family END
  FROM expected_column
  JOIN found_table USING (source_schema, source_table)
  LEFT JOIN pg_attribute source_column
         ON source_column.attrelid = found_table.relation_oid AND source_column.attname = expected_column.source_column
        AND NOT source_column.attisdropped
  LEFT JOIN pg_type column_type ON column_type.oid = source_column.atttypid
 WHERE found_table.relation_oid IS NOT NULL
   AND (source_column.attnum IS NULL
        OR column_type.typname IN ('json', '_json', 'xml', '_xml')
        OR (expected_column.accepted_types IS NOT NULL AND column_type.typname <> ALL (expected_column.accepted_types)))
UNION ALL
SELECT 'STOP', 'existing board schema', 'board',
       'a schema named board exists: these migrations install only on a database without one'
 WHERE to_regnamespace('board') IS NOT NULL
ORDER BY 1 DESC, 2, 3;

-- Data checks. Read-only, each one scans a source table once. Every returned row stops the install.
SELECT * FROM (${unique('eagle', 'id')}
UNION ALL${unique('fox', 'denId')}
UNION ALL${unique('moose', 'id')}
UNION ALL${unique('otter', 'id')}
UNION ALL${unique('boar', 'id')}
UNION ALL${unique('hornet', 'id')}
UNION ALL${notNull('isGrazing')}
UNION ALL${notNull('isTimeCritical')}
UNION ALL
SELECT 'STOP', 'not a timestamp', ${literal(table('eagle') + '.' + col('eagle', 'latestEventAt'))},
       count(*) || ' values do not start with a date (yyyy-mm-dd), for example: ' || min(${col('eagle', 'latestEventAt')}::text)
  FROM ${table('eagle')}
 WHERE ${col('eagle', 'latestEventAt')} IS NOT NULL AND ${col('eagle', 'latestEventAt')}::text !~ '^\\d{4}-\\d{2}-\\d{2}'
HAVING count(*) > 0
) data_problem(level, check_name, object, problem);
`;
}

function afterInstallSql(names, expectedTriggers) {
  const table = `${quoteIdentifier(names.source.eagle.schema)}.${quoteIdentifier(names.source.eagle.table)}`;
  return renameBoardWords(`-- Board check after the install. Read-only. Every row of the first result must show ok = true.
SELECT 'source triggers installed and ENABLE ALWAYS' AS check_name, '${expectedTriggers}' AS expected, count(*)::text AS actual,
       count(*) = ${expectedTriggers} AS ok
  FROM pg_trigger source_trigger
  JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
 WHERE NOT source_trigger.tgisinternal AND trigger_function.pronamespace = to_regnamespace('board')
   AND source_trigger.tgenabled = 'A'
UNION ALL
SELECT 'flat rows equal source rows', (SELECT count(*) FROM @@SOURCE@@)::text, count(*)::text,
       count(*) = (SELECT count(*) FROM @@SOURCE@@)
  FROM board.eagle_row;

-- The queue: source changes that are waiting to reach the flat rows, by reason. With the drain running, a second
-- read a minute later must not show the same oldest row.
SELECT queue_reason, count(*) AS queue_rows, count(DISTINCT eagle_id) AS queued_eagles,
       count(*) FILTER (WHERE failed_attempts > 0) AS failing_rows, min(created_at) AS oldest_queued_at
  FROM board.eagle_sync_queue
 GROUP BY queue_reason
 ORDER BY queue_reason;

-- The change log. With the cleanup running, the oldest row is not older than about one day.
SELECT count(*) AS change_log_rows, min(changed_at) AS oldest_change_at, max(changed_at) AS newest_change_at
  FROM board.change_log;
`, names).split('@@SOURCE@@').join(table);
}

// ---------------------------------------------------------------------------------------------------------------
// The documents for the repository, written for the actual names
// ---------------------------------------------------------------------------------------------------------------
// A document names source tables with the placeholders of the templates and computed values with @@TOKENS@@. Board
// identifiers take the chosen words only inside code, never in prose.
function renderDocument(text, names, tokens) {
  const lines = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    const opening = /^--#if (\w+)$/.exec(line);
    if (opening) { skipping = names.source[opening[1]] === null; continue; }
    if (line === '--#end') { skipping = false; continue; }
    if (!skipping) lines.push(line);
  }
  const sourceNames = [];
  const marked = lines.join('\n')
    .replace(/@@([A-Z_]+)@@/g, (token, key) => tokens[key] ?? fail('unknown document token ' + token))
    .replace(PLACEHOLDER, (placeholder, _identifier, _alias, key) => {
      const name = lookup(names, key);
      if (typeof name !== 'string') fail('a document names ' + placeholder + ', which the names file does not give as a name');
      return TYPE_MARK + (sourceNames.push(name) - 1) + TYPE_MARK;
    });
  return marked
    .replace(/```[^]*?```|`[^`\n]+`/g, (code) => renameBoardWords(code, names))
    .replace(new RegExp(TYPE_MARK + '(\\d+)' + TYPE_MARK, 'g'), (mark, index) => sourceNames[Number(index)]);
}

// ---------------------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------------------
const [, , namesFile, outputFolder] = process.argv;
if (!namesFile || !outputFolder) fail('usage: node render.mjs <names.json> <output folder>');
const names = readNames(namesFile);

const templateFolder = join(kitFolder, 'templates');
const found = readdirSync(templateFolder).sort();
if (found.join() !== [...MIGRATIONS].sort().join()) fail('the templates folder does not hold exactly the expected migrations');

const templates = MIGRATIONS.flatMap((name) => ['up.sql', 'down.sql'].map((file) => ({
  name, file, text: readFileSync(join(templateFolder, name, file), 'utf8').replace(/\r\n/g, '\n'),
})));
checkBoardCollisions(templates.map((template) => template.text), names);

const notes = new Set();
const rendered = templates.map((template) => ({ ...template, sql: render(template.text, names, `${template.name}/${template.file}`, notes) }));
for (const { name, file, sql } of rendered) {
  if (/\{\{|\}\}|^--#/m.test(sql)) fail(`${name}/${file}: a placeholder was not replaced`);
}

rmSync(outputFolder, { recursive: true, force: true });
const folderNames = MIGRATIONS.map((name, index) => `${names.firstMigrationVersion + index}_${name}`);
MIGRATIONS.forEach((name, index) => {
  const folder = join(outputFolder, 'migrations', folderNames[index]);
  mkdirSync(folder, { recursive: true });
  for (const { file, sql } of rendered.filter((entry) => entry.name === name)) writeFileSync(join(folder, file), sql);
});
const optionalTablesPresent = OPTIONAL_TABLES.filter((table) => names.source[table] !== null).length;
const expectedTriggers = (19 - (OPTIONAL_TABLES.length - optionalTablesPresent)) * 3;

const documentFolder = join(outputFolder, 'docs', 'board');
mkdirSync(join(documentFolder, 'checks'), { recursive: true });
writeFileSync(join(documentFolder, 'checks', '01-before-install.sql'), preflightSql(names));
writeFileSync(join(documentFolder, 'checks', '02-after-install.sql'), afterInstallSql(names, expectedTriggers));
const tokens = {
  COUNT: String(MIGRATIONS.length),
  TRIGGERS: String(expectedTriggers),
  MAIN_TABLE: `${names.source.eagle.schema}.${names.source.eagle.table}`,
  HASURA_DATABASE: names.hasuraDatabase,
  TIMER_FILE: names.maintenanceTimerFile,
  TIMER_SWITCH: names.maintenanceTimerSwitch,
  FOLDERS: folderNames.map((folder, index) => `${index + 1}. \`${folder}\``).join('\n'),
  DOWN_COMMANDS: '```\n' + MIGRATIONS.map((name, index) =>
    `hasura migrate apply --version ${names.firstMigrationVersion + index} --type down --database-name ${names.hasuraDatabase}`)
    .reverse().join('\n') + '\n```',
};
for (const file of readdirSync(join(kitFolder, 'repo-docs')).sort()) {
  const text = readFileSync(join(kitFolder, 'repo-docs', file), 'utf8').replace(/\r\n/g, '\n');
  const document = renderDocument(text, names, tokens);
  if (/\{\{|\}\}|@@|^--#/m.test(document)) fail(`repo-docs/${file}: a placeholder was not replaced`);
  writeFileSync(join(documentFolder, file), document);
}
mkdirSync(join(outputFolder, 'replicator'), { recursive: true });
writeFileSync(join(outputFolder, 'replicator', 'board-maintenance.ts'),
              renameBoardWords(readFileSync(join(kitFolder, 'replicator', 'board-maintenance.ts'), 'utf8').replace(/\r\n/g, '\n'), names));

writeFileSync(join(outputFolder, 'RENDER_REPORT.md'), `# Render report

Names file: \`${namesFile}\`

Migrations written, in apply order:

${folderNames.map((folder, index) => `${index + 1}. \`${folder}\``).join('\n')}

Parts left out because the actual schema does not have them:

${notes.size ? [...notes].map((note) => `- ${note}`).join('\n') : '- none'}

Source triggers expected after the install: ${expectedTriggers}
`);
console.log(`Rendered ${MIGRATIONS.length} migrations to ${outputFolder}`);
for (const note of notes) console.log('  left out: ' + note);
