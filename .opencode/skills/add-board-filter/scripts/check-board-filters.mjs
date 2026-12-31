// Checks that every board filter is present in every place a filter must be listed.
//
//   node check-board-filters.mjs [repository root]
//
// The list of filters is read from boardFiltersSchema. For each one the script looks for it in the six other
// places below and prints what is missing. It reads source text only: it runs no code and needs no build.
// Exit code 0: nothing is missing. Exit code 1: something is missing, or a file or section was not found.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repositoryRoot = resolve(process.argv[2] ?? process.cwd());

const FILES = {
  schema: 'packages/models/src/board-filters/board-filters.schemas.ts',
  normalizer: 'packages/utils/src/board-filters/board-filters.utils.ts',
  dependencies: 'packages/service/src/board/query-dependencies/query-dependencies.constants.ts',
  sql: 'packages/service/src/board/sql/board-filters.sql.ts',
  graphql: 'packages/service/src/api/graphql/schema.graphql',
  metadataTool: 'tools/sql/verify-board-query-metadata.mjs',
  sqlSpec: 'packages/service/test/board/sql/board-filters.sql.spec.ts',
};

const problems = [];

const read = (file) => {
  try {
    return readFileSync(join(repositoryRoot, file), 'utf8').replaceAll('\r\n', '\n');
  } catch {
    problems.push(`${file}: the file was not found`);

    return '';
  }
};

// The text between `start` and the first `end` after it, or '' (and a problem) when either is missing.
const section = (text, start, end, file) => {
  const startIndex = text.indexOf(start);
  const endIndex = startIndex < 0 ? -1 : text.indexOf(end, startIndex + start.length);

  if (endIndex < 0) {
    if (text !== '') problems.push(`${file}: the section that starts with "${start}" was not found`);

    return '';
  }

  return text.slice(startIndex + start.length, endIndex);
};

const keysOf = (objectBody) =>
  new Set([...objectBody.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\??:/gm)].map((match) => match[1]));

const hasWord = (text, word) => new RegExp(`\\b${word}\\b`).test(text);

const schemaText = read(FILES.schema);
const filters = [
  ...keysOf(section(schemaText, 'export const boardFiltersSchema = z.object({', '\n});', FILES.schema)),
];

if (filters.length === 0) problems.push(`${FILES.schema}: no filter was found in boardFiltersSchema`);

const normalizerText = read(FILES.normalizer);
const normalizerKeys = keysOf(
  section(normalizerText, 'export const normalizeBoardFilters', 'satisfies', FILES.normalizer),
);

const dependenciesText = read(FILES.dependencies);
const dependencyKeys = keysOf(
  section(dependenciesText, 'export const FILTER_FIELDS', '\n};', FILES.dependencies),
);

const sqlText = read(FILES.sql);

const graphqlText = read(FILES.graphql);
const graphqlKeys = keysOf(section(graphqlText, 'input FiltersInput {', '\n}', FILES.graphql));

const metadataToolText = read(FILES.metadataTool);
const metadataCases = section(metadataToolText, 'const filterCases = [', '\n];', FILES.metadataTool);

const sqlSpecText = read(FILES.sqlSpec);
const everyFilterTest = section(
  sqlSpecText,
  "it('produces exactly one binding per placeholder when every filter is set'",
  '\n  });',
  FILES.sqlSpec,
);

for (const filter of filters) {
  if (!normalizerKeys.has(filter)) {
    problems.push(`${filter}: not in normalizeBoardFilters (${FILES.normalizer})`);
  }
  if (!dependencyKeys.has(filter)) {
    problems.push(`${filter}: not in FILTER_FIELDS (${FILES.dependencies})`);
  }
  if (!new RegExp(`\\bfilters\\.${filter}\\b`).test(sqlText) && !sqlText.includes(`['${filter}',`)) {
    problems.push(`${filter}: no SQL condition reads it (${FILES.sql})`);
  }
  if (!graphqlKeys.has(filter)) {
    problems.push(`${filter}: not in input FiltersInput (${FILES.graphql})`);
  }
  if (!hasWord(metadataCases, filter)) {
    problems.push(`${filter}: no case in filterCases (${FILES.metadataTool})`);
  }
  if (!hasWord(everyFilterTest, filter)) {
    problems.push(`${filter}: not set in the "every filter is set" test (${FILES.sqlSpec})`);
  }
}

for (const graphqlKey of graphqlKeys) {
  if (!filters.includes(graphqlKey)) {
    problems.push(`${graphqlKey}: in input FiltersInput but not in boardFiltersSchema (${FILES.schema})`);
  }
}

if (problems.length > 0) {
  process.stderr.write(`Board filters: ${problems.length} problem(s)\n`);
  for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`Board filters: all ${filters.length} filters are listed in every place.\n`);
}
