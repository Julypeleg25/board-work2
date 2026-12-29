// Shared by the two scripts of this skill: reading the migration files and finding the objects they define.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MIGRATIONS_DIRECTORY = 'packages/eagles-db/sql/migrations';
export const VERIFY_CONSTANTS_FILE = 'packages/eagles-db/src/verify/verify.constants.ts';
export const MIGRATION_NAME_PATTERN = /^(\d{4})-[a-z0-9]+(-[a-z0-9]+)*\.sql$/;

export const readMigrations = (repositoryRoot) => {
  const directory = join(repositoryRoot, MIGRATIONS_DIRECTORY);

  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(directory, name), 'utf8').replaceAll('\r\n', '\n') }));
};

// The index just after the parenthesis that closes the one at `openIndex`.
const indexAfterClosingParenthesis = (text, openIndex) => {
  let depth = 0;

  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === '(') depth += 1;
    if (text[index] === ')') depth -= 1;
    if (depth === 0) return index + 1;
  }

  return text.length;
};

const DEFINITION_PATTERN = /CREATE OR REPLACE (FUNCTION|PROCEDURE|VIEW) ([a-z_]+\.[a-z_0-9]+)/g;

// Every function, procedure and view a migration defines: its kind, name, arguments as written, and whole text.
export const findDefinitions = (sql) => {
  const definitions = [];

  for (const match of sql.matchAll(DEFINITION_PATTERN)) {
    const [, kind, name] = match;
    const nameEnd = match.index + match[0].length;
    let argumentsText = '';
    let endIndex;

    if (kind === 'VIEW') {
      endIndex = sql.indexOf(';', nameEnd) + 1;
    } else {
      const argumentsEnd = indexAfterClosingParenthesis(sql, sql.indexOf('(', nameEnd));
      const bodyStart = sql.indexOf('$$', argumentsEnd);
      const bodyEnd = sql.indexOf('$$', bodyStart + 2);

      argumentsText = sql.slice(sql.indexOf('(', nameEnd), argumentsEnd);
      endIndex = sql.indexOf(';', bodyEnd) + 1;
    }

    definitions.push({ kind, name, argumentsText, text: sql.slice(match.index, endIndex) });
  }

  return definitions;
};

// The argument types of a definition, without argument names' spacing and without default values, so that two
// definitions can be compared: "(max_eagles int DEFAULT 500)" and "(max_eagles int)" are the same signature.
export const toSignature = (argumentsText) =>
  argumentsText
    .slice(1, -1)
    .split(',')
    .map((argument) =>
      argument
        .replace(/\s+DEFAULT\s+.*$/is, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase(),
    )
    .filter((argument) => argument !== '')
    .join(', ');
