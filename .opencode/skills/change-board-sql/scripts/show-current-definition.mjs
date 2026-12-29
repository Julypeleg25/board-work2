// Prints the definition of a board function, procedure or view that is in force: the one in the last migration
// that defines it.
//
//   node show-current-definition.mjs board.sync_queued_eagles [repository root]
//
// Copy the printed statement whole into the new migration and change it there.
import { resolve } from 'node:path';
import { findDefinitions, readMigrations, toSignature } from './board-sql.lib.mjs';

const objectName = process.argv[2];
const repositoryRoot = resolve(process.argv[3] ?? process.cwd());

if (!objectName) {
  process.stderr.write('Give the name with its schema, for example: board.sync_queued_eagles\n');
  process.exit(1);
}

const found = readMigrations(repositoryRoot).flatMap(({ name, sql }) =>
  findDefinitions(sql)
    .filter((definition) => definition.name === objectName)
    .map((definition) => ({ ...definition, migration: name })),
);

if (found.length === 0) {
  process.stderr.write(`No migration defines ${objectName}.\n`);
  process.exit(1);
}

const current = found.at(-1);
const signatures = new Set(found.map((definition) => toSignature(definition.argumentsText)));

process.stdout.write(`-- ${current.kind} ${objectName}\n`);
process.stdout.write(`-- defined in: ${found.map((definition) => definition.migration).join(', ')}\n`);
process.stdout.write(`-- in force:   ${current.migration}\n`);
if (signatures.size > 1) {
  process.stdout.write(`-- NOTE: it was defined with ${signatures.size} different argument lists.\n`);
}
process.stdout.write(`\n${current.text}\n`);
