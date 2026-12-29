// Checks the rules of the board migration files that no compiler and no test checks.
//
//   node check-migrations.mjs [repository root] [--base <git ref>]
//
//   1. Every file name is NNNN-words.sql, and the numbers are 0001, 0002, ... with no number missing or twice.
//   2. No migration that exists on the base branch (default: main) was changed, renamed or deleted.
//   3. A function or procedure that is defined again with a different argument list has a DROP for the old one
//      in the same file.
//   4. The number of triggers the migrations install equals EXPECTED_TRIGGER_COUNT of the verify.
//
// It reads source text only and needs no database. Exit code 0: no problem. Exit code 1: a problem was found.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  findDefinitions,
  MIGRATION_NAME_PATTERN,
  MIGRATIONS_DIRECTORY,
  readMigrations,
  toSignature,
  VERIFY_CONSTANTS_FILE,
} from './board-sql.lib.mjs';

const TRIGGERS_PER_INSTALLATION = 3;

const commandArguments = process.argv.slice(2);
const baseIndex = commandArguments.indexOf('--base');
const baseRef = baseIndex >= 0 ? commandArguments[baseIndex + 1] : 'main';
const positionalArguments = commandArguments.filter(
  (_, index) => baseIndex < 0 || (index !== baseIndex && index !== baseIndex + 1),
);
const repositoryRoot = resolve(positionalArguments[0] ?? process.cwd());

const problems = [];
const notices = [];
const migrations = readMigrations(repositoryRoot);

// 1. File names and numbers.
migrations.forEach(({ name }, index) => {
  const number = MIGRATION_NAME_PATTERN.exec(name)?.[1];

  if (!number) {
    problems.push(`${name}: the name must be four digits, a dash, lower-case words with dashes, and .sql`);
  } else if (Number(number) !== index + 1) {
    problems.push(`${name}: expected the number ${String(index + 1).padStart(4, '0')} at this position`);
  }
});

// 2. Migrations of the base branch are unchanged.
const git = (...gitArguments) =>
  execFileSync('git', gitArguments, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

try {
  git('rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`);

  const baseFiles = git('ls-tree', '-r', '--name-only', baseRef, '--', MIGRATIONS_DIRECTORY)
    .split('\n')
    .filter((file) => file.endsWith('.sql'));

  for (const file of baseFiles) {
    const baseText = git('show', `${baseRef}:${file}`).replaceAll('\r\n', '\n');
    let currentText;

    try {
      currentText = readFileSync(join(repositoryRoot, file), 'utf8').replaceAll('\r\n', '\n');
    } catch {
      problems.push(
        `${file}: exists on ${baseRef} and was deleted or renamed. A migration is never removed.`,
      );
      continue;
    }

    if (currentText !== baseText) {
      problems.push(`${file}: exists on ${baseRef} and was changed. A change is a new migration file.`);
    }
  }

  if (baseFiles.length === 0) {
    notices.push(`${baseRef} holds no migration, so every migration counts as new.`);
  }
} catch {
  problems.push(
    `Could not read the git ref "${baseRef}". Pass the branch the work will merge into: --base <ref>.`,
  );
}

// 3. A different argument list needs a DROP of the old one.
const lastSignatureByName = new Map();

for (const { name: migrationName, sql } of migrations) {
  for (const definition of findDefinitions(sql)) {
    if (definition.kind === 'VIEW') continue;

    const signature = toSignature(definition.argumentsText);
    const previousSignature = lastSignatureByName.get(definition.name);
    const dropsOldOne = new RegExp(
      `DROP (FUNCTION|PROCEDURE)( IF EXISTS)? ${definition.name.replace('.', '\\.')}\\b`,
    ).test(sql);

    if (previousSignature !== undefined && previousSignature !== signature && !dropsOldOne) {
      problems.push(
        `${migrationName}: ${definition.name} is defined with (${signature}) but was (${previousSignature}), ` +
          `and the file has no DROP for the old one. Both would exist side by side.`,
      );
    }

    lastSignatureByName.set(definition.name, signature);
  }
}

// 4. The trigger count.
const allSql = migrations.map(({ sql }) => sql).join('\n');
const installations = new Set(
  [
    ...allSql.matchAll(
      /SELECT board\.install_source_triggers\('([^']+)',\s*'([^']+)',\s*'[^']+'(?:,\s*'[^']*')?(?:,\s*trigger_name_prefix\s*=>\s*'([^']+)')?\)/g,
    ),
  ].map(([, schema, table, prefix]) => `${schema}.${table}/${prefix ?? 'board'}`),
);
const expectedTriggerCount = Number(
  /EXPECTED_TRIGGER_COUNT = (\d+)/.exec(
    readFileSync(join(repositoryRoot, VERIFY_CONSTANTS_FILE), 'utf8'),
  )?.[1],
);

if (/\b(DROP TRIGGER|CREATE (OR REPLACE )?TRIGGER (?!%I))/.test(allSql)) {
  notices.push(
    'A migration creates or drops a trigger without board.install_source_triggers, so the trigger count ' +
      'cannot be computed from the files. Check EXPECTED_TRIGGER_COUNT by hand.',
  );
} else if (installations.size * TRIGGERS_PER_INSTALLATION !== expectedTriggerCount) {
  problems.push(
    `The migrations install ${installations.size * TRIGGERS_PER_INSTALLATION} triggers ` +
      `(${installations.size} installations of ${TRIGGERS_PER_INSTALLATION}), but EXPECTED_TRIGGER_COUNT in ` +
      `${VERIFY_CONSTANTS_FILE} is ${expectedTriggerCount}.`,
  );
}

for (const notice of notices) process.stdout.write(`Note: ${notice}\n`);

if (problems.length > 0) {
  process.stderr.write(`Board migrations: ${problems.length} problem(s)\n`);
  for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Board migrations: ${migrations.length} files, names and numbers in order, none of ${baseRef} changed, ` +
      `${installations.size * TRIGGERS_PER_INSTALLATION} triggers as the verify expects.\n`,
  );
}
