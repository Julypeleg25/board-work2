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

The folder names sort in the order the migrations are applied.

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

Without it the number is 1. Raise it to have an applied migration reverted and applied again, for example
when what the migration created was removed by something else. Each database remembers the number it last
applied, in the column `times_applied` that the package adds to Knex's table.

**A location**, which names both and the table where Knex records the applied migrations:

```ts
const location: MigrationsLocation = {
  migrationsDirectory: join(__dirname, 'sql', 'migrations'),
  migrationsConfigFile: join(__dirname, 'sql', 'migrations.json'),
  migrationsStateTable: 'board_db_migrations',
  migrationsStateSchema: 'public',
};
```

Two services must not share one migrations state table. Each would see the other's migrations as missing files.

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
`{ lock_timeout: '30000ms' }`; pass `{}` for none.

`knex` is a peer dependency: the caller installs it, with `pg`.

| Function                                                                        | What it does                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadMigrationsConfig(location)`                                                | Reads the configuration file. Fails, with the name of the file, when it is not valid or does not list every migration folder once, in order.                                                                                                    |
| `setMigrationStates(database, location, migrationsConfig, transactionSettings)` | Sets each of the settings for the transaction. Then reverts the applied migrations whose state is `down`, and those whose `timesApplied` is higher than the database remembers, the last one first. Then it applies the migrations whose state is `up` and that are not applied or were just reverted, in order. Returns the names of both. |

## What it promises

- **One transaction.** All the reverts and applies of one call commit together. When one fails, the database
  is as it was before the call.
- **A failure names its migration and file:** `Migration <name> failed (<up.sql or down.sql>): <the database
error>`. The full Knex error is the `cause`.
- **Nothing is done twice.** A call on a database that is already in the described state changes nothing.
  A raised `timesApplied` acts once: the next call finds the same number in the database.
- **A database that never had a migration applies it once,** whatever its `timesApplied`.

## What it does not do

- It does not know which migration depends on which. Whether reverting one from the middle of the list is
  safe depends only on its `down.sql`.
- It does not coordinate two callers that start at the same moment on the same database.
- A `?` in a SQL file is passed as text. A file that contains `\?` is not supported.

## Tests

`test/` holds two small migrations of its own. The integration tests need the test database:
`npm run db:test:up`, then `npx vitest run --config vitest.integration.config.ts packages/sql-migrations`.
