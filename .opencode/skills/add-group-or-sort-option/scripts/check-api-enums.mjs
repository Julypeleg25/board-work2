// Checks that every enum of the API schema holds the same values as the constant object of the same name in
// the models package.
//
//   node check-api-enums.mjs [repository root]
//
// The two lists are written by hand in two files, and neither the compiler nor a test compares them. A value
// in the models only is refused by the API; a value in the API schema only is refused by the input check.
// It reads source text only and needs no build.
// Exit code 0: every enum matches. Exit code 1: a difference, or an enum with no constant object.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repositoryRoot = resolve(process.argv[2] ?? process.cwd());
const GRAPHQL_SCHEMA_FILE = 'packages/service/src/api/graphql/schema.graphql';
const MODELS_SOURCE_DIRECTORY = 'packages/models/src';

const readText = (file) => readFileSync(join(repositoryRoot, file), 'utf8').replaceAll('\r\n', '\n');

const constantsFiles = readdirSync(join(repositoryRoot, MODELS_SOURCE_DIRECTORY), { recursive: true })
  .map((file) => join(MODELS_SOURCE_DIRECTORY, String(file)).replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.constants.ts'));

// The values of `export const <name> = { KEY: 'VALUE', ... } as const`, and the file that holds it.
const findModelsValues = (name) => {
  for (const file of constantsFiles) {
    const body = new RegExp(`export const ${name} = \\{([^}]*)\\} as const`).exec(readText(file))?.[1];

    if (body !== undefined) {
      return { file, values: [...body.matchAll(/:\s*'([^']+)'/g)].map((match) => match[1]) };
    }
  }

  return undefined;
};

const problems = [];
const graphqlEnums = [...readText(GRAPHQL_SCHEMA_FILE).matchAll(/^enum (\w+) \{([^}]*)\}/gm)].map(
  ([, name, body]) => ({
    name,
    values: body
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  }),
);

if (graphqlEnums.length === 0) problems.push(`${GRAPHQL_SCHEMA_FILE}: no enum was found`);

for (const { name, values } of graphqlEnums) {
  const models = findModelsValues(name);

  if (models === undefined) {
    problems.push(
      `${name}: an enum of ${GRAPHQL_SCHEMA_FILE} with no constant object in ${MODELS_SOURCE_DIRECTORY}`,
    );
    continue;
  }

  for (const value of values) {
    if (!models.values.includes(value))
      problems.push(`${name}.${value}: in ${GRAPHQL_SCHEMA_FILE}, not in ${models.file}`);
  }
  for (const value of models.values) {
    if (!values.includes(value))
      problems.push(`${name}.${value}: in ${models.file}, not in ${GRAPHQL_SCHEMA_FILE}`);
  }
}

if (problems.length > 0) {
  process.stderr.write(`API enums: ${problems.length} problem(s)\n`);
  for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `API enums: ${graphqlEnums.map(({ name, values }) => `${name} (${values.length})`).join(', ')} match the models.\n`,
  );
}
