# @herd/sql-migrations

Puts a PostgreSQL database in the state that a folder of SQL migrations and one configuration file describe.

It has no NestJS and knows nothing about the Board. `packages/board-db` uses it to install the `board`
schema.

## What you give it

**A folder of migrations.** One folder for each migration, with two files:

```
migrations/
  1796256000000_board_schema/
    up.sql      applies the migration
    down.sql    reverts it
  1796256000001_board_tables/
    up.sql
    down.sql
```

The migrations are applied in the order of the folder names, sorted as text. Begin every name with a number of the
same length: as text, `10_b` comes before `2_a`. Everything in the folder counts as a migration, so keep no other
files there.

The files run inside one transaction. Do not write `BEGIN` or `COMMIT` in them, or a statement that cannot run in a
transaction, such as `CREATE INDEX CONCURRENTLY`.

**A configuration file.** It lists every migration folder once, in the same order, with its state:

```json
[
  { "name": "1796256000000_board_schema", "state": "up" },
  { "name": "1796256000001_board_tables", "state": "down" }
]
```

- `up`: the migration is applied in the database.
- `down`: the migration is not applied in the database.

A line may also say how many times the migration must have been applied:

```json
{ "name": "1796256000001_board_tables", "state": "up", "timesApplied": 2 }
```

`timesApplied` is a whole number above 0, and 1 when it is left out. Raise it to have an applied migration reverted
and applied again, for example when what the migration created was removed by something else. Each database remembers
the number it last applied, in the column `times_applied` that the package adds to Knex's table. The number only goes
up: one that is lower than the database remembers is ignored, with no error.

A line has no other fields.

**A location**, which names both and the table where Knex records the applied migrations:

```ts
import { join } from 'node:path';
import type { MigrationsLocation } from '@herd/sql-migrations';

const location: MigrationsLocation = {
  migrationsDirectory: join(__dirname, 'sql', 'migrations'),
  migrationsConfigFile: join(__dirname, 'sql', 'migrations.json'),
  migrationsStateTable: 'board_db_migrations',
  migrationsStateSchema: 'public',
};
```

The schema `migrationsStateSchema` must exist before the first call. Knex creates two tables in it: the state table,
and its lock table, which has the same name with `_lock` at the end.

Two services must not share one migrations state table. Each would see the other's migrations as missing files, and
fail.

## How to use it

```ts
import { loadMigrationsConfig, setMigrationStates } from '@herd/sql-migrations';

const migrationsConfig = loadMigrationsConfig(location);
const { revertedMigrations, appliedMigrations } = await setMigrationStates(
  database,
  location,
  migrationsConfig,
  transactionSettings,
);
```

`database` is the caller's Knex instance. `transactionSettings` holds database settings by name, for example
`{ lock_timeout: '30000ms' }`; pass `{}` for none. They hold for the transaction of this call only.

`knex` is a peer dependency: the caller installs it, with `pg`.

**`loadMigrationsConfig(location)`** reads the configuration file and returns its lines, each with its `timesApplied`.
It fails, with the path of the file, when the file is not valid or does not list every migration folder once, in
order. It does not touch a database.

**`setMigrationStates(database, location, migrationsConfig, transactionSettings)`** does this in one transaction:

1. It sets each of the settings.
2. It creates Knex's two tables and the column `times_applied` when they are missing, and reads which migrations are
   applied.
3. It reverts the applied migrations whose state is `down`, and those whose `timesApplied` is higher than the database
   remembers, the last one first.
4. It applies the migrations whose state is `up` and that are not applied or were just reverted, in order.

It returns the names of the migrations it reverted and applied, as `revertedMigrations` and `appliedMigrations`.

The package also exports the types `MigrationsLocation`, `MigrationConfig` (one line of the configuration),
`MigrationState` (`'up' | 'down'`), `TransactionSettings` and `ChangedMigrations` (what `setMigrationStates` returns).

## What it promises

- **One transaction.** All the reverts and applies of one call commit together. When one fails, the database
  is as it was before the call.
- **A failure of a SQL file names the migration and the file.** The full Knex error is the `cause`.
- **Nothing is done twice.** A call on a database that is already in the described state reverts and applies nothing.
  A raised `timesApplied` acts once: the next call finds the same number in the database.
- **A database that never had a migration applies it once,** whatever its `timesApplied`, and remembers that number.

## When it fails

- **`<file>: Invalid migrations configuration:`** and one line for each wrong field. A `state` is not `up` or `down`,
  a `timesApplied` is not a whole number above 0, or a line has an unknown field.
- **`<file>: Invalid migrations configuration: it must list every migration once, in order.`** and the configured and
  the existing names. The configuration file and the folders differ.
- **`<file>:`** and an error about JSON or about reading. The file is not JSON, or the file or the folder of migrations
  does not exist.
- **`Migration <name> failed (up.sql): <the database error>`**, or the same with `down.sql`. The SQL failed, and the
  whole call was rolled back.
- **`The migration directory is corrupt, the following files are missing: <name>`.** The message is Knex's own. The
  database has applied a migration that has no folder. Put the folder back, revert the migration with the state
  `down`, and only then delete the folder.

## What it does not do

- **It does not look at the SQL of an applied migration.** A changed `up.sql` does nothing in a database that already
  applied it. Write a new migration instead.
- **It does not know which migration depends on which.** Whether reverting one from the middle of the list is
  safe depends only on its `down.sql` and on what still uses its objects.
- **It does not coordinate two processes.** Call it from one process at a time for each database.
- **It does not take parameters in the SQL files.** A `?` is passed to the database as text. Do not write `\?`.

## Tests

`test/fixtures` holds two small migrations and their configuration file. Run the tests from the root of the repository:

- The unit tests cover the configuration file: `npx vitest run packages/sql-migrations`.
- The integration tests cover reverting and applying. They need a disposable database
  (`docs/06-local-build-run-and-test.md` 6.2):
  `npx vitest run --config vitest.integration.config.ts packages/sql-migrations`.
