// Shared by render-analysis.mjs and mask.mjs: reading the names file, and replacing real names with herd names.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const kitFolder = dirname(fileURLToPath(import.meta.url));
export const expected = JSON.parse(readFileSync(join(kitFolder, 'expected-objects.json'), 'utf8'));

// The current kit calls this column moose.isBlocked; the clean production kit will call it moose.isPrevented.
// A names file may hold either key. Both mean the same column.
export const SAME_KEY = { 'moose.isPrevented': 'moose.isBlocked' };

export function stop(message) {
  console.error('\nSTOP: ' + message + '\nNothing more was done. Report this to the owner and wait.\n');
  process.exit(1);
}

// ---------------------------------------------------------------------------------------------------------------
// The names file. Read as it is: the names in it are the correct ones. Nothing here changes or "fixes" a name.
// ---------------------------------------------------------------------------------------------------------------
export function readNamesFile(file) {
  if (!file || !existsSync(file)) stop('names file not found: ' + file);
  let names;
  try { names = JSON.parse(readFileSync(file, 'utf8')); } catch (error) { stop('the names file is not valid JSON: ' + error.message); }
  return buildModel(names);
}

export function buildModel(names) {
  const report = { missingTables: [], absentTables: [], missingColumns: [], nullColumns: [], unknownTables: [],
                   unknownColumns: [], jsonPathColumns: [], notAName: [], blockedKey: null };
  const tables = {};
  const isName = (value) => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_$]*$/.test(value);

  for (const [tableKey, columnKeys] of Object.entries(expected.sourceColumns)) {
    const entry = names.source?.[tableKey];
    if (entry === null) { report.absentTables.push(tableKey); continue; }
    if (entry === undefined) { report.missingTables.push(tableKey); continue; }
    if (!isName(entry.schema)) report.notAName.push(`${tableKey}@schema`);
    if (!isName(entry.table)) report.notAName.push(tableKey);
    if (!isName(entry.schema) || !isName(entry.table)) continue;
    const table = { schema: entry.schema, table: entry.table, columns: {}, arrayTypes: entry.arrayTypes ?? {} };
    const given = { ...(entry.columns ?? {}) };
    for (const [newKey, oldKey] of Object.entries(SAME_KEY)) {
      const [newTable, newColumn] = newKey.split('.');
      const oldColumn = oldKey.split('.')[1];
      if (newTable !== tableKey) continue;
      if (newColumn in given && oldColumn in given) report.notAName.push(`${newKey} and ${oldKey} are both given`);
      if (newColumn in given) { given[oldColumn] = given[newColumn]; delete given[newColumn]; report.blockedKey = newKey; }
      else if (oldColumn in given) report.blockedKey = oldKey;
    }
    for (const columnKey of Object.keys(columnKeys)) {
      const value = given[columnKey];
      const key = `${tableKey}.${columnKey}`;
      if (value === undefined) report.missingColumns.push(key);
      else if (value === null) report.nullColumns.push(key);
      else if (typeof value === 'object') {
        const pathIsValid = isName(value.jsonColumn) && Array.isArray(value.path) && value.path.length > 0
          && value.path.every((part) => typeof part === 'string' && /^[A-Za-z0-9_]+$/.test(part));
        if (!pathIsValid) report.notAName.push(key);
        else { table.columns[columnKey] = { jsonColumn: value.jsonColumn, path: value.path }; report.jsonPathColumns.push(key); }
      } else if (!isName(value)) report.notAName.push(key);
      else table.columns[columnKey] = value;
    }
    for (const columnKey of Object.keys(given)) {
      if (!(columnKey in columnKeys)) report.unknownColumns.push(`${tableKey}.${columnKey}`);
    }
    tables[tableKey] = table;
  }
  for (const tableKey of Object.keys(names.source ?? {})) {
    if (!(tableKey in expected.sourceColumns)) report.unknownTables.push(tableKey);
  }
  const boardName = /^[a-z][a-z0-9_]*$/;
  const words = {};
  const identifiers = {};
  for (const [word, replacement] of Object.entries(names.board?.words ?? {})) {
    if (boardName.test(String(replacement))) words[word] = replacement; else report.notAName.push(`board.words.${word}`);
  }
  for (const [identifier, replacement] of Object.entries(names.board?.identifiers ?? {})) {
    if (boardName.test(String(replacement))) identifiers[identifier] = replacement; else report.notAName.push(`board.identifiers.${identifier}`);
  }
  if (report.notAName.length) {
    stop('these entries of the names file are not plain names, so no query can be written with them:\n  - '
      + report.notAName.join('\n  - '));
  }
  return { tables, words, identifiers, report };
}

// A Board identifier as this repository named it (the same rule as render.mjs of the Board kit).
export function boardName(model, identifier) {
  if (identifier in model.identifiers) return model.identifiers[identifier];
  return identifier.split('_').map((part) => model.words[part] ?? part).join('_');
}

// ---------------------------------------------------------------------------------------------------------------
// Real names and their herd names
// ---------------------------------------------------------------------------------------------------------------
// Words that give nothing away: the herd vocabulary itself and PostgreSQL's own default schema.
function herdVocabulary() {
  const vocabulary = new Set(['public', 'board', ...expected.boardWords]);
  for (const [tableKey, columnKeys] of Object.entries(expected.sourceColumns)) {
    vocabulary.add(tableKey.toLowerCase());
    for (const columnKey of Object.keys(columnKeys)) vocabulary.add(columnKey.toLowerCase());
  }
  for (const key of Object.keys(SAME_KEY)) vocabulary.add(key.split('.')[1].toLowerCase());
  for (const columns of Object.values(expected.tables)) for (const column of columns) vocabulary.add(column.name);
  return vocabulary;
}

// Every real name of the names file that must not leave the repository, with the herd name that replaces it.
export function realNames(model) {
  const vocabulary = herdVocabulary();
  const herdNamesOf = new Map();
  const add = (real, herd) => {
    if (vocabulary.has(real.toLowerCase())) return;
    if (!herdNamesOf.has(real)) herdNamesOf.set(real, new Set());
    herdNamesOf.get(real).add(herd);
  };
  for (const [tableKey, table] of Object.entries(model.tables)) {
    add(table.schema, 'SCHEMA');
    add(table.table, tableKey);
    for (const [columnKey, value] of Object.entries(table.columns)) {
      if (typeof value === 'string') add(value, `${tableKey}.${columnKey}`);
      else {
        add(value.jsonColumn, `${tableKey}.${columnKey}:document`);
        value.path.forEach((part, index) => add(part, `${tableKey}.${columnKey}:path${index + 1}`));
      }
    }
  }
  const label = (herdNames) => {
    const list = [...herdNames].sort();
    const leaves = new Set(list.map((name) => name.split('.').pop()));
    if (list.length > 2 && leaves.size === 1) return `<*.${[...leaves][0]}>`;
    return '<' + list.slice(0, 3).join('|') + (list.length > 3 ? '|...' : '') + '>';
  };
  const boardReal = new Map();
  for (const [word, replacement] of Object.entries(model.words)) if (!vocabulary.has(replacement)) boardReal.set(replacement, word);
  const boardIdentifiers = new Map();
  for (const [identifier, replacement] of Object.entries(model.identifiers)) boardIdentifiers.set(replacement, identifier);
  return {
    names: [...herdNamesOf].map(([real, herdNames]) => ({ real, herd: label(herdNames) }))
      .sort((a, b) => b.real.length - a.real.length || (a.real < b.real ? -1 : 1)),
    boardWords: boardReal,
    boardIdentifiers,
  };
}

const escapeForPattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Replaces every real name that stands as a word of its own, and every renamed Board word inside an identifier.
export function mask(text, real) {
  let result = text;
  for (const { real: name, herd } of real.names) {
    result = result.replace(new RegExp(`(?<![A-Za-z0-9_$<])${escapeForPattern(name)}(?![A-Za-z0-9_$>])`, 'g'), herd);
  }
  if (real.boardWords.size || real.boardIdentifiers.size) {
    result = result.replace(/(?<![A-Za-z0-9_$%<])[a-z][a-z0-9_]*(?![A-Za-z0-9_$>])/g, (identifier) => {
      if (real.boardIdentifiers.has(identifier)) return real.boardIdentifiers.get(identifier);
      return identifier.split('_').map((part) => real.boardWords.get(part) ?? part).join('_');
    });
  }
  return result;
}

// Every place where a real name is still readable. A name of 4 letters or more is searched inside longer words
// too, in any letter case, because code and index names join words. A shorter name is searched as a whole word.
export function leaks(text, real, allowed = new Set()) {
  const found = [];
  const candidates = [...real.names.map((entry) => entry.real), ...real.boardWords.keys(), ...real.boardIdentifiers.keys()]
    .filter((name) => !allowed.has(name.toLowerCase()));
  text.split('\n').forEach((line, index) => {
    const lowerLine = line.toLowerCase();
    for (const name of candidates) {
      const isThere = name.length >= 4
        ? lowerLine.includes(name.toLowerCase())
        : new RegExp(`(?<![A-Za-z0-9_$])${escapeForPattern(name)}(?![A-Za-z0-9_$])`).test(line);
      if (isThere) found.push({ line: index + 1, name });
    }
  });
  return found;
}

// A names file made of invented names, for the self-tests: every real name differs from its herd name.
export function selfTestModel() {
  const source = {};
  for (const [tableKey, columnKeys] of Object.entries(expected.sourceColumns)) {
    const columns = {};
    for (const columnKey of Object.keys(columnKeys)) {
      const key = `${tableKey}.${columnKey}`;
      columns[columnKey] = expected.jsonPathColumns.includes(key)
        ? { jsonColumn: `Qz${tableKey}Doc`, path: [`qz${columnKey}Path`] }
        : `Qz${tableKey}${columnKey}`;
    }
    const arrayTypes = Object.fromEntries(expected.arrayColumns.filter((key) => key.startsWith(tableKey + '.'))
      .map((key) => [key.split('.')[1], 'varchar[]']));
    source[tableKey] = { schema: tableKey === 'hornet' ? 'qzOtherSchema' : 'qzSchema', table: `Qz${tableKey}Table`, columns, arrayTypes };
  }
  return buildModel({ source, board: { words: { eagle: 'qzbird', wolves: 'qzpack' }, identifiers: {} } });
}
