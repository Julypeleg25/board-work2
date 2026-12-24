// Maintainer tool. The agent in the actual repository never runs it.
//
//   node build-analysis-expected.mjs
//
// Reads ../board-kit (render.mjs and every template) and writes ../board-analysis-kit/expected-objects.json: every key of the names file
// and every object the current Board kit creates. Run it again whenever the kit changes, so the analysis kit
// compares a database with the kit as it is now. It fails when a template holds something it cannot read.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const kitFolder = join(here, '..', 'board-kit');
const fail = (message) => { console.error('BUILD FAILED: ' + message); process.exit(1); };
const read = (path) => readFileSync(path, 'utf8').split('\r').join('');

// ---- the constants of render.mjs ------------------------------------------------------------------------------
const renderSource = read(join(kitFolder, 'render.mjs'));
function constantOf(name) {
  const start = renderSource.indexOf(`const ${name} = `);
  if (start < 0) fail(`render.mjs has no constant ${name}`);
  const from = start + `const ${name} = `.length;
  const open = renderSource[from];
  const close = { '{': '}', '[': ']' }[open];
  if (!close) fail(`render.mjs: ${name} is not an object or a list`);
  let depth = 0;
  for (let index = from; index < renderSource.length; index += 1) {
    if (renderSource[index] === open) depth += 1;
    if (renderSource[index] === close) depth -= 1;
    if (depth === 0) return new Function('return ' + renderSource.slice(from, index + 1))();
  }
  return fail(`render.mjs: ${name} is not closed`);
}
const sourceColumns = constantOf('SOURCE_COLUMNS');
const jsonPathColumns = constantOf('JSON_PATH_COLUMNS');
const arrayColumns = constantOf('ARRAY_COLUMNS');
const typeFamilies = constantOf('TYPE_FAMILIES');
const optionalTables = constantOf('OPTIONAL_TABLES');
const boardWords = constantOf('BOARD_WORDS');
const migrations = constantOf('MIGRATIONS');

// ---- the templates --------------------------------------------------------------------------------------------
const templateFolder = join(kitFolder, 'templates');
if (readdirSync(templateFolder).sort().join() !== [...migrations].sort().join()) fail('templates do not match MIGRATIONS');
const template = (name) => read(join(templateFolder, name, 'up.sql'));
const withoutComments = (sql) => sql.replace(/--(?!#).*$/gm, '');
const allSql = migrations.map((name) => withoutComments(template(name))).join('\n');

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const character of text) {
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (character === ',' && depth === 0) { parts.push(current.trim()); current = ''; } else current += character;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
function bodyAfter(sql, from) {
  const open = sql.indexOf('(', from);
  let depth = 0;
  for (let index = open; index < sql.length; index += 1) {
    if (sql[index] === '(') depth += 1;
    if (sql[index] === ')') depth -= 1;
    if (depth === 0) return sql.slice(open + 1, index);
  }
  return fail('an opening bracket is not closed');
}

// PostgreSQL shows a type by its full name (format_type). The templates use the short names.
const TYPE_NAMES = {
  text: 'text', 'text[]': 'text[]', 'int[]': 'integer[]', int: 'integer', integer: 'integer', boolean: 'boolean',
  timestamptz: 'timestamp with time zone', smallint: 'smallint', bigserial: 'bigint', 'char(1)': 'character(1)',
  xid8: 'xid8', 'geometry(Point, 4326)': 'geometry(Point,4326)',
};

const tables = {};
const constraints = [];
const sequences = [];
for (const match of allSql.matchAll(/CREATE TABLE IF NOT EXISTS board\.(\w+)\s*\(/g)) {
  const tableName = match[1];
  tables[tableName] = [];
  for (const item of splitTopLevel(bodyAfter(allSql, match.index))) {
    const named = /^CONSTRAINT (\w+)/.exec(item);
    if (named) { constraints.push({ table: tableName, name: named[1] }); continue; }
    const column = /^(\w+)\s+(.+?)(?=\s+(?:PRIMARY KEY|NOT NULL|DEFAULT|CHECK)\b|$)/s.exec(item);
    if (!column) fail(`${tableName}: cannot read the column "${item}"`);
    const typeName = TYPE_NAMES[column[2].replace(/\s+/g, ' ').trim()];
    if (!typeName) fail(`${tableName}.${column[1]}: unknown type "${column[2]}": add it to TYPE_NAMES`);
    tables[tableName].push({ name: column[1], type: typeName, notNull: /\b(NOT NULL|PRIMARY KEY)\b/.test(item) });
    if (/\bPRIMARY KEY\b/.test(item)) constraints.push({ table: tableName, name: `${tableName}_pkey` });
    if (/\bCHECK\b/.test(item)) constraints.push({ table: tableName, name: `${tableName}_${column[1]}_check` });
    if (/^bigserial\b/.test(column[2])) sequences.push(`${tableName}_${column[1]}_seq`);
  }
}

const indexes = Object.keys(tables).map((tableName) => ({ name: `${tableName}_pkey`, table: tableName, definition: 'primary key' }));
for (const match of allSql.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)\s+ON board\.(\w+)\s+([^;]+);/g)) {
  indexes.push({ name: match[1], table: match[2], definition: match[3].replace(/\s+/g, ' ').trim() });
}

const views = [...allSql.matchAll(/CREATE OR REPLACE VIEW board\.(\w+)/g)].map((match) => match[1]);

const routines = [];
for (const match of allSql.matchAll(/CREATE OR REPLACE (FUNCTION|PROCEDURE) board\.(\w+)\s*\(/g)) {
  const argumentsText = bodyAfter(allSql, match.index + match[0].length - 1);
  const inputArguments = splitTopLevel(argumentsText).filter((argument) => !/^OUT\b/.test(argument)).length;
  if (routines.some((routine) => routine.name === match[2])) fail(`two routines are named ${match[2]}`);
  routines.push({ name: match[2], kind: match[1] === 'FUNCTION' ? 'f' : 'p', inputArguments });
}

// The rows of board.expected_source_triggers() and board.required_source_indexes(), with the optional parts marked.
function valueRows(sql, functionName) {
  const start = sql.indexOf(`FUNCTION board.${functionName}()`);
  if (start < 0) fail(`no function ${functionName}`);
  const body = sql.slice(sql.indexOf('$$', start) + 2, sql.indexOf('$$;', start));
  const rows = [];
  let onlyWith = null;
  for (const line of body.split('\n')) {
    const opening = /^--#if (\w+)$/.exec(line);
    if (opening) { onlyWith = opening[1]; continue; }
    if (line === '--#end') { onlyWith = null; continue; }
    const row = /^\s*\((.*)\),?\s*$/.exec(line);
    if (row) rows.push({ cells: splitTopLevel(row[1]), onlyWith });
    else if (line.trim() && !/^\s*VALUES\s*$/.test(line)) fail(`${functionName}: cannot read the line "${line.trim()}"`);
  }
  return rows;
}
const unquote = (cell) => (cell === 'NULL' ? null : /^'(.*)'$/.exec(cell)?.[1] ?? fail(`not a literal: ${cell}`));
const tableKeyOf = (cell) => /^'\{\{(\w+)\}\}'$/.exec(cell)?.[1] ?? fail(`not a table placeholder: ${cell}`);
const columnKeyOf = (cell) => /^'\{\{(\w+\.\w+)\}\}'$/.exec(cell)?.[1] ?? fail(`not a column placeholder: ${cell}`);

const sourceTriggers = valueRows(withoutComments(template('board_source_triggers')), 'expected_source_triggers')
  .flatMap(({ cells, onlyWith }) => {
    if (cells.length !== 5) fail('expected_source_triggers: a row does not have 5 values');
    const argumentKey = /^'\{\{(\w+\.\w+)\}\}'$/.exec(cells[4])?.[1] ?? null;
    return ['after_insert', 'after_update', 'after_delete'].map((suffix) => ({
      table: tableKeyOf(cells[1]), name: `${unquote(cells[2])}_${suffix}`, function: unquote(cells[3]),
      argumentKey, argument: argumentKey ? null : unquote(cells[4]), onlyWith,
    }));
  });

const sourceIndexes = valueRows(withoutComments(template('board_source_indexes')), 'required_source_indexes')
  .map(({ cells, onlyWith }) => {
    if (cells.length !== 5) fail('required_source_indexes: a row does not have 5 values');
    return { column: columnKeyOf(cells[2]), method: unquote(cells[3]), operatorClass: unquote(cells[4]), onlyWith };
  });

const listIn = (pattern, label) => {
  const found = pattern.exec(allSql);
  if (!found) fail(`cannot find ${label}`);
  return splitTopLevel(found[1]).map((value) => (/^'/.test(value) ? unquote(value) : Number(value)));
};
const changeKinds = listIn(/CHECK \(kind IN \(([^)]*)\)\)/, 'the change kinds');
const queueReasons = listIn(/CHECK \(queue_reason IN \(([^)]*)\)\)/, 'the queue reasons');

for (const [label, list, least] of [['tables', Object.keys(tables), 4], ['indexes', indexes, 17], ['views', views, 4],
  ['routines', routines, 40], ['source triggers', sourceTriggers, 57], ['source indexes', sourceIndexes, 24]]) {
  if (list.length < least) fail(`only ${list.length} ${label} found: the templates changed in a way this tool cannot read`);
}

const expected = {
  note: 'Generated by build-analysis-expected.mjs from the Board kit. Do not edit by hand.',
  sourceColumns, jsonPathColumns, arrayColumns, typeFamilies, optionalTables, boardWords,
  tables, constraints, sequences, indexes, views, routines, sourceTriggers, sourceIndexes, changeKinds, queueReasons,
};
writeFileSync(join(here, '..', 'board-analysis-kit', 'expected-objects.json'), JSON.stringify(expected, null, 1) + '\n');
console.log(`Wrote expected-objects.json: ${Object.keys(tables).length} tables, ${indexes.length} indexes, `
  + `${views.length} views, ${routines.length} routines, ${sourceTriggers.length} source triggers, `
  + `${sourceIndexes.length} source index lookups, kinds ${changeKinds.join(' ')}, ${queueReasons.length} queue reasons`);
