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
  'board_remove_first_port',               // removes an earlier Board, if the database has one
  'board_schema',                          // the schema
  'board_tables',                          // flat rows, change log, queue, install state
  'board_indexes',                         // indexes of the change log and the queue
  'board_source_indexes',                  // the indexes the Board needs on the source tables
  'board_row_sync',                        // computes and writes flat rows
  'board_sync_queue',                      // sync at once or queue; the queue worker's functions
  'board_source_lookups',                  // from a changed source row to the eagles it belongs to
  'board_entity_trigger_functions',        // eagle, moose, essence, otter, fox, owl, boar, badger
  'board_membership_trigger_functions',    // wolf, hawk, elephant, hornet, policy, score
  'board_notification_trigger_functions',  // preset, names, filter options: change log only
  'board_source_triggers',                 // puts the triggers on the source tables
  'board_health',                          // views that show what is wrong
  'board_maintenance',                     // rebuild, stale-row count, change-log cleanup, restore
  'board_initial_build',                   // fills the flat table
  'board_finish_build',                    // indexes the flat table and marks the Board ready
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
    id: 'id', meadow: 'text', biteCause: 'text', code: 'text', hasPartner: 'boolean', isBlocked: 'boolean or text',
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

  return `-- Board preflight. Read-only. Run it with the database user that Hasura uses, before any migration.
-- Every row with level STOP must be gone before you continue. A row with level INFO is information only.
-- An empty result means: nothing stops the install.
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
SELECT 'INFO', 'existing board schema', 'board',
       CASE WHEN to_regclass('board.install_state') IS NULL
            THEN 'an earlier Board install exists: migration board_remove_first_port removes it and all its triggers'
            ELSE 'this Board is already installed: do not apply the migrations again' END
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

function afterInstallSql(names, optionalTablesPresent) {
  const expectedTriggers = (19 - (OPTIONAL_TABLES.length - optionalTablesPresent)) * 3;
  const boardRow = renameBoardIdentifier('eagle_row', names.board?.words ?? {}, names.board?.identifiers ?? {});
  return `-- Board check after the install. Read-only. Every row must show ok = true.
SELECT 'source triggers installed' AS check_name, '${expectedTriggers}' AS expected, count(*)::text AS actual, count(*) = ${expectedTriggers} AS ok
  FROM board.trigger_status
UNION ALL
SELECT 'triggers not ENABLE ALWAYS', '0', count(*)::text, count(*) = 0 FROM board.trigger_status WHERE NOT ok
UNION ALL
SELECT 'trigger problems', '0', count(*)::text, count(*) = 0 FROM board.trigger_problems
UNION ALL
SELECT 'index problems', '0', count(*)::text, count(*) = 0 FROM board.index_problems
UNION ALL
SELECT 'source rows without a flat row', '0', missing::text, missing = 0 FROM board.missing_and_leftover_rows()
UNION ALL
SELECT 'flat rows without a source row', '0', extra::text, extra = 0 FROM board.missing_and_leftover_rows()
UNION ALL
SELECT 'flat rows equal source rows', board.${renameBoardIdentifier('source_eagle_count', names.board?.words ?? {}, names.board?.identifiers ?? {})}()::text, count(*)::text,
       count(*) = board.${renameBoardIdentifier('source_eagle_count', names.board?.words ?? {}, names.board?.identifiers ?? {})}()
  FROM board.${boardRow}
UNION ALL
SELECT 'build marked complete', 'a time', coalesce(initial_build_completed_at::text, 'NULL'), initial_build_completed_at IS NOT NULL
  FROM board.install_state;

-- If "trigger problems" or "index problems" is not 0, these show which:
SELECT * FROM board.trigger_problems;
SELECT * FROM board.index_problems;
`;
}

function triggerSmokeSql(names) {
  const board = (identifier) => renameBoardIdentifier(identifier, names.board?.words ?? {}, names.board?.identifiers ?? {});
  const present = Object.keys(SOURCE_COLUMNS).filter((key) => names.source[key] !== null);
  const table = (key) => `${quoteIdentifier(names.source[key].schema)}.${quoteIdentifier(names.source[key].table)}`;
  const id = (key) => quoteIdentifier(names.source[key].columns.id);
  const trailStep = quoteIdentifier(names.source.eagle.columns.trailStep);
  return `-- Board trigger smoke check. Changes nothing: the whole script runs in one transaction that is rolled back.
-- Part 1 fires every Board trigger with a statement that touches no row, which makes PostgreSQL execute each
-- trigger function once. A trigger function that names a column the table does not have fails here.
-- Part 2 changes one source row and checks that the flat row and the change log follow.
-- Success is the notice "BOARD SMOKE PASSED". Any error is a failure: copy it to the report and stop.
BEGIN;

${present.map((key) => `INSERT INTO ${table(key)} SELECT * FROM ${table(key)} WHERE false;
UPDATE ${table(key)} SET ${id(key)} = ${id(key)} WHERE false;
DELETE FROM ${table(key)} WHERE false;`).join('\n')}

DO $$
DECLARE
  target_id     text;
  changes_before bigint;
  changes_after  bigint;
BEGIN
  SELECT ${id('eagle')} INTO target_id FROM ${table('eagle')} ORDER BY ${id('eagle')} LIMIT 1;
  IF target_id IS NULL THEN
    RAISE NOTICE 'BOARD SMOKE PASSED (part 2 skipped: the main source table is empty)';
    RETURN;
  END IF;
  SELECT count(*) INTO changes_before FROM board.change_log;
  UPDATE ${table('eagle')} SET ${trailStep} = left(coalesce(${trailStep}, ''), 200) || ' board smoke'
   WHERE ${id('eagle')} = target_id;
  SELECT count(*) INTO changes_after FROM board.change_log;
  IF NOT EXISTS (SELECT 1 FROM board.${board('eagle_row')}
                  WHERE ${board('eagle_id')} = target_id AND ${board('trail_step')} LIKE '% board smoke') THEN
    RAISE EXCEPTION 'BOARD SMOKE FAILED: the flat row of % did not follow the source update', target_id;
  END IF;
  IF changes_after <= changes_before THEN
    RAISE EXCEPTION 'BOARD SMOKE FAILED: no change-log row was written for %', target_id;
  END IF;
  RAISE NOTICE 'BOARD SMOKE PASSED';
END $$;

ROLLBACK;
`;
}

// ---------------------------------------------------------------------------------------------------------------
// Operation scripts: what OPERATIONS.md tells the reader to run after the install. Written in the reference
// vocabulary and renamed like the migrations, so they call the Board objects by the names this install gave them.
// ---------------------------------------------------------------------------------------------------------------
function operationScripts(names) {
  const scripts = {
    '01-status.sql': `-- Board status. Read-only. Run it at any time.
-- 1. One row of totals. Healthy: triggers_not_always = 0, trigger_problems = 0, index_problems = 0,
--    eagle_rows = eagle_source_rows, initial_build_completed_at is a time.
SELECT * FROM board.health;

-- 2. The queue: source changes that are waiting to reach the flat rows.
SELECT count(*)                                   AS queue_rows,
       count(DISTINCT eagle_id)                   AS queued_eagles,
       count(*) FILTER (WHERE failed_attempts > 0) AS failing_rows,
       max(failed_attempts)                       AS most_failed_attempts,
       min(queued_at)                             AS oldest_queued_at
  FROM board.eagle_sync_queue;

-- 3. The change log.
SELECT count(*)                                              AS change_log_rows,
       min(changed_at)                                       AS oldest_change_at,
       max(changed_at)                                       AS newest_change_at,
       pg_size_pretty(pg_total_relation_size('board.change_log')) AS change_log_size
  FROM board.change_log;

-- 4. Each of these must return no rows.
SELECT * FROM board.trigger_problems;
SELECT * FROM board.index_problems;

-- 5. Must return 0 and 0.
SELECT * FROM board.missing_and_leftover_rows();
`,
    '02-drain-queue.sql': `-- Drains the Board queue: one call syncs up to 500 queued rows and removes them from the queue.
-- Run this ONE statement again and again until it returns 0. Each run must be its own transaction (autocommit).
-- It returns the number of queue rows it handled. 0 means: nothing is due right now.
SELECT board.sync_queued_eagles(500) AS queue_rows_handled;
`,
    '03-queue-after-drain.sql': `-- Run after 02-drain-queue.sql returned 0. Read-only.
-- remaining_rows must be 0. Rows that remain have failed and wait for their next attempt (retry_at).
SELECT count(*)                                   AS remaining_rows,
       count(*) FILTER (WHERE failed_attempts > 0) AS failing_rows,
       min(retry_at)                              AS next_retry_at
  FROM board.eagle_sync_queue;

-- The failing ones, at most 20. Copy this result into the report if it is not empty.
SELECT eagle_id, count(*) AS queue_rows, max(failed_attempts) AS failed_attempts, min(queued_at) AS queued_at, max(retry_at) AS retry_at
  FROM board.eagle_sync_queue
 WHERE failed_attempts > 0
 GROUP BY eagle_id
 ORDER BY max(failed_attempts) DESC, eagle_id
 LIMIT 20;
`,
    '04-clean-change-log.sql': `-- Deletes change-log rows older than one day, at most 10000 per run.
-- Run this ONE statement again and again until it returns 0. Each run must be its own transaction (autocommit).
SELECT board.delete_expired_change_log_rows(10000, interval '1 day') AS deleted_rows;
`,
    '05-rebuild.sql': `-- Recomputes every flat row from the source tables, 500 at a time, and writes only the rows that differ.
-- Source writes continue while it runs. Safe to run again. It can take long on a large table: it prints progress.
-- It must run as a single top-level statement, NOT inside a transaction: it commits after each 500.
-- The error "invalid transaction termination" means your client wrapped it in a transaction: stop and ask.
CALL board.rebuild(500);
`,
    '06-count-stale-rows.sql': `-- Counts the flat rows that differ from the source tables right now, and changes nothing.
-- Costs about as much as a rebuild. Must run as a single top-level statement, NOT inside a transaction.
-- Expected result when the queue is empty: 0.
CALL board.count_stale_rows(0, 500);
`,
    '07-restore-after-source-replacement.sql': `-- For the case that a source table was replaced by a new table of the same name (a reload job that swaps tables).
-- The new table has no Board triggers. This puts the triggers back, creates the source indexes the Board needs
-- and the new table lacks, and recomputes every flat row. Safe to run again.
-- It must run as a single top-level statement, NOT inside a transaction.
CALL board.restore_after_source_replacement(500);
`,
    '90-emergency-drop.sql': `-- EMERGENCY ONLY. Removes the whole Board from the database without the down migrations.
-- Use it only when OPERATIONS.md sends you here and the owner agreed in writing. It does not touch any source row.
-- It removes: every trigger that calls a function of schema board, every index the Board created on a source
-- table (those with the comment 'board source index'), and schema board with everything in it.
-- It does NOT change what Hasura believes is applied: OPERATIONS.md tells you how to correct that afterwards.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  outside_dependents text;
  board_trigger      record;
  board_index        regclass;
BEGIN
  IF to_regnamespace('board') IS NOT NULL THEN
    -- Dropping the schema must not take anything outside it along.
    SELECT string_agg(DISTINCT dependent.oid::regclass::text, ', ') INTO outside_dependents
      FROM pg_depend dependency
      JOIN pg_rewrite view_rule ON view_rule.oid = dependency.objid AND dependency.classid = 'pg_rewrite'::regclass
      JOIN pg_class dependent ON dependent.oid = view_rule.ev_class
      JOIN pg_class board_relation ON board_relation.oid = dependency.refobjid AND dependency.refclassid = 'pg_class'::regclass
     WHERE board_relation.relnamespace = to_regnamespace('board')
       AND dependent.relnamespace <> to_regnamespace('board');
    IF outside_dependents IS NOT NULL THEN
      RAISE EXCEPTION 'these views outside the board schema read it and would be dropped with it: %', outside_dependents;
    END IF;

    FOR board_trigger IN
      SELECT source_trigger.tgname, source_trigger.tgrelid::regclass AS source_table
        FROM pg_trigger source_trigger
        JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
       WHERE NOT source_trigger.tgisinternal
         AND trigger_function.pronamespace = to_regnamespace('board')
       ORDER BY 2, 1
    LOOP
      EXECUTE format('DROP TRIGGER %I ON %s', board_trigger.tgname, board_trigger.source_table);
      RAISE NOTICE 'dropped trigger % on %', board_trigger.tgname, board_trigger.source_table;
    END LOOP;
  END IF;

  FOR board_index IN
    SELECT index_relation.oid::regclass
      FROM pg_class index_relation
     WHERE index_relation.relkind = 'i'
       AND obj_description(index_relation.oid, 'pg_class') = 'board source index'
     ORDER BY 1
  LOOP
    EXECUTE format('DROP INDEX %s', board_index);
    RAISE NOTICE 'dropped index %', board_index;
  END LOOP;

  DROP SCHEMA IF EXISTS board CASCADE;
  RAISE NOTICE 'BOARD DROPPED';
END $$;

COMMIT;

-- Expected results: NULL, 0, 0.
SELECT to_regnamespace('board');
SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'board\\_%';
SELECT count(*) FROM pg_class WHERE obj_description(oid, 'pg_class') = 'board source index';
`,
  };
  return Object.fromEntries(Object.entries(scripts).map(([file, sql]) => [file, renameBoardWords(sql, names)]));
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
MIGRATIONS.forEach((name, index) => {
  const folder = join(outputFolder, 'migrations', `${names.firstMigrationVersion + index}_${name}`);
  mkdirSync(folder, { recursive: true });
  for (const { file, sql } of rendered.filter((entry) => entry.name === name)) writeFileSync(join(folder, file), sql);
});
const optionalTablesPresent = OPTIONAL_TABLES.filter((table) => names.source[table] !== null).length;
mkdirSync(join(outputFolder, 'checks'), { recursive: true });
writeFileSync(join(outputFolder, 'checks', '01-preflight.sql'), preflightSql(names));
writeFileSync(join(outputFolder, 'checks', '02-after-install.sql'), afterInstallSql(names, optionalTablesPresent));
writeFileSync(join(outputFolder, 'checks', '03-trigger-smoke.sql'), triggerSmokeSql(names));

mkdirSync(join(outputFolder, 'operations'), { recursive: true });
for (const [file, sql] of Object.entries(operationScripts(names))) writeFileSync(join(outputFolder, 'operations', file), sql);

const probeVersion = names.firstMigrationVersion - 1;
const probeFolder = join(outputFolder, 'probe', `${probeVersion}_board_transaction_probe`);
mkdirSync(probeFolder, { recursive: true });
writeFileSync(join(probeFolder, 'up.sql'), `-- Board transaction probe. This migration is MEANT TO FAIL, and to leave nothing behind when it does.
SET LOCAL lock_timeout = '5s';
CREATE TABLE public.board_transaction_probe (lock_timeout_seen text);
DO $$
BEGIN
  IF current_setting('lock_timeout') <> '5s' THEN
    RAISE EXCEPTION 'BOARD PROBE BAD: SET LOCAL did not last, so this migration is not running in one transaction';
  END IF;
  RAISE EXCEPTION 'BOARD PROBE GOOD: this failure is expected';
END $$;
`);
writeFileSync(join(probeFolder, 'down.sql'), `DROP TABLE IF EXISTS public.board_transaction_probe;\n`);

writeFileSync(join(outputFolder, 'RENDER_REPORT.md'), `# Render report

Names file: \`${namesFile}\`

Migrations written, in apply order:

${MIGRATIONS.map((name, index) => `${index + 1}. \`${names.firstMigrationVersion + index}_${name}\``).join('\n')}

Parts left out because the actual schema does not have them:

${notes.size ? [...notes].map((note) => `- ${note}`).join('\n') : '- none'}

Source triggers expected after the install: ${(19 - (OPTIONAL_TABLES.length - optionalTablesPresent)) * 3}
`);
console.log(`Rendered ${MIGRATIONS.length} migrations to ${outputFolder}`);
for (const note of notes) console.log('  left out: ' + note);
