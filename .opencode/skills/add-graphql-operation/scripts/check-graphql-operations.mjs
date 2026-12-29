// Checks that the operations of the API schema and the resolvers of the service are the same list.
//
//   node check-graphql-operations.mjs [repository root]
//
//   1. Every field of type Query, Mutation and Subscription in schema.graphql has a resolver method with the
//      decorator of that kind and that name. Without one the service starts, and the operation fails or
//      answers null when a client calls it.
//   2. Every such decorator names a field of the schema.
//   3. Every resolver class is listed in the module, or none of its operations is served.
//
// It reads source text only and needs no build.
// Exit code 0: the lists agree. Exit code 1: a difference was found.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repositoryRoot = resolve(process.argv[2] ?? process.cwd());
const GRAPHQL_SCHEMA_FILE = 'packages/service/src/api/graphql/schema.graphql';
const RESOLVERS_DIRECTORY = 'packages/service/src/api/graphql/resolvers';
const MODULE_FILE = 'packages/service/src/app/eagles.module.ts';
const OPERATION_KINDS = ['Query', 'Mutation', 'Subscription'];

const readText = (file) => readFileSync(join(repositoryRoot, file), 'utf8').replaceAll('\r\n', '\n');

const problems = [];
const schemaText = readText(GRAPHQL_SCHEMA_FILE);
const moduleText = readText(MODULE_FILE);

// "Query.eaglesByIds", "Subscription.board", ... A field starts a line with exactly two spaces; the arguments
// of a field written over several lines are indented deeper, and a description starts with a quote.
const schemaOperations = new Set(
  OPERATION_KINDS.flatMap((kind) => {
    const body = new RegExp(`^type ${kind} \\{\\n([\\s\\S]*?)\\n\\}`, 'm').exec(schemaText)?.[1] ?? '';

    return [...body.matchAll(/^ {2}([A-Za-z_]\w*)\s*[(:]/gm)].map((match) => `${kind}.${match[1]}`);
  }),
);

if (schemaOperations.size === 0) problems.push(`${GRAPHQL_SCHEMA_FILE}: no operation was found`);

const resolverOperations = new Map();

for (const fileName of readdirSync(join(repositoryRoot, RESOLVERS_DIRECTORY))) {
  if (!fileName.endsWith('.resolver.ts')) continue;

  const file = `${RESOLVERS_DIRECTORY}/${fileName}`;
  const resolverText = readText(file);

  for (const [, kind, name] of resolverText.matchAll(/@(Query|Mutation|Subscription)\(\s*'(\w+)'/g)) {
    resolverOperations.set(`${kind}.${name}`, file);
  }

  for (const [, className] of resolverText.matchAll(/export class (\w+)/g)) {
    if (!new RegExp(`\\b${className}\\b`).test(moduleText)) {
      problems.push(`${className} (${file}): not listed in ${MODULE_FILE}`);
    }
  }
}

for (const operation of schemaOperations) {
  if (!resolverOperations.has(operation)) {
    problems.push(`${operation}: in ${GRAPHQL_SCHEMA_FILE}, and no resolver method has its decorator`);
  }
}

for (const [operation, file] of resolverOperations) {
  if (!schemaOperations.has(operation)) {
    problems.push(`${operation}: a resolver in ${file}, and not in ${GRAPHQL_SCHEMA_FILE}`);
  }
}

if (problems.length > 0) {
  process.stderr.write(`GraphQL operations: ${problems.length} problem(s)\n`);
  for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `GraphQL operations: all ${schemaOperations.size} operations of the schema have a resolver, and every ` +
      `resolver class is in the module.\n`,
  );
}
