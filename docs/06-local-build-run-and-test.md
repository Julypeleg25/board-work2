# Building, running and testing locally

This document says how to build, run and test the code, and what to run before handing a change over.

## 1. What you need

- Node.js 20.6 or newer. `npm run start:board-db` uses `--env-file`, which older versions do not have.
- `npm install` at the repository root. The repository is one npm workspace; there is no install step for a
  single package.
- A PostgreSQL 14 database with PostGIS, only for running a service or the integration tests. Building, type
  checking and the unit tests need none. For the integration tests its user must be allowed to create
  extensions (`postgis`, `pg_stat_statements`, `pg_trgm`). Section 1.1 gives a local one.
- For the unit tests, three packages built, because the other packages import them as built packages:
  - `packages/models` and `packages/utils`. `npm test` builds them first. `npx vitest run` alone does not,
    and then runs against the last build.
  - `packages/sql-migrations`, for the unit test of the database service's migrations. `npm test` does not
    build it: run `npm run build:board-db` once before it.

### 1.1 A local database

These commands need Docker. They touch only containers that they created themselves.

| Command | What it does |
|---|---|
| `npm run db:test:up` | Starts an empty PostgreSQL 14 with PostGIS on `127.0.0.1:55433` and marks it as the disposable test database (6.2). |
| `npm run db:install` | Creates the source tables, then the `board` schema from the migration files. With `-- --source-only`, the source tables alone. |
| `npm run db:seed` | Fills the source tables with a few test rows. |
| `npm run db:reset` | Drops the schemas `board`, `herd`, `zoo` and `upstream`, and the two tables in which the database service records its migrations. |
| `npm run db:test:down` | Removes the container and its data. |
| `npm run cluster:up`, `npm run cluster:down` | A primary on port 55434 with a streaming replica on port 55435, to run the services as in production: one writes, the other reads the replica. Both start empty: `cluster:up` first removes the cluster of the last run. `.env.local.example` holds their addresses. |

- **For the integration tests** the first command is enough: the tests create the tables themselves.
- **To run the database service on this database,** install the source tables only. It applies the migrations
  itself, and fails when the `board` schema is already there.
- **To clear a database, use `db:reset`; do not drop the schemas by hand.** The table
  `public.board_db_migrations` is outside them and says which migrations are applied. If it stays, the database
  service installs nothing at its next start, and its jobs fail.

## 2. The packages and their build order

| Package | Depends on | Built by |
|---|---|---|
| `packages/models` | nothing | `npm run build:service` |
| `packages/utils` | `models` | `npm run build:service` |
| `packages/service` | `models`, `utils` | `npm run build:service` |
| `packages/sql-migrations` | nothing in this repository | `npm run build:board-db` |
| `packages/board-db` | `sql-migrations` | `npm run build:board-db` |

The TypeScript compiler builds them in this order by project references. The API service's integration tests
install the `board` schema by running the migration files of `packages/board-db/sql` directly; they do not
need the database service built.

Three things about the build are not obvious:

- **`npm run build:service` does one thing the compiler does not:** it copies `schema.graphql` into `dist`
  (`scripts/copy-assets.mjs`). Running `tsc` alone leaves the built service without its schema, or with an
  old one. Always build the service with the npm script.
- **The built output is read by a check.** `tools/sql/verify-board-query-metadata.mjs` loads the service from
  `packages/service/dist`. It checks what was last built, not what is in the editor.
- **Before removing or un-exporting anything in the service, search `tools/` too.** The
  metadata check reads `EAGLE_BOARD_ROW_COLUMN`, `GROUP_FIELDS`, `SORT_FIELDS` and `EAGLE_ENTITY_DATA_SQL`
  from `dist`. The compiler does not know about these readers.

## 3. The commands

Run all of them from the repository root.

| Command | What it does | Needs a database |
|---|---|---|
| `npm run typecheck` | Compiles every package and its tests, except `packages/web`, then runs the metadata check (3.1) and the list checks (3.2). | No |
| `npx vitest run` | The unit tests of every package except `packages/web`. | No |
| `npm test` | Builds `models` and `utils`, then runs the same unit tests. | No |
| `npm run test:web` | The tests of `packages/web`. | No |
| `npm run build` | Builds everything, the client and web included, and runs the metadata check. | No |
| `npm run build:service` | Builds `models`, `utils` and the API service, and copies the schema. | No |
| `npm run build:board-db` | Builds the database service. | No |
| `npm run check:query-metadata` | The metadata check alone. Build the service first. | No |
| `npm run check:api-lists` | The list checks alone. They need no build. | No |
| `npm run format` | Prettier, over the whole repository. It writes Unix line endings into files that have Windows ones, so format only the files you changed (section 7). | No |
| `npm run test:integration` | Builds the API service and runs every integration test. It does not build the database service: run `npm run build:board-db` first for that package's tests. | **Yes** |
| `npm run start:service` | Starts the built API service (section 4). | Yes |
| `npm run start:board-db` | Starts the built database service (section 5). | **Yes, and it changes it** |

### 3.1 The metadata check

`npm run check:query-metadata` is part of `npm run typecheck`. It runs no SQL. It reads the built service and
the migration files, and fails when:

- a board, count or search statement reads a flat-row column that the query's dependencies do not declare;
- the flat row's columns differ between the table, the sync function's insert and update lists,
  `board.changed_fields`, and the service's `EAGLE_BOARD_ROW_COLUMN`;
- `board.on_eagle_change` does not watch an eagle column that the sync or the entity data reads.

A failure here is a real defect, the kind that makes a board go stale without any error. Fix the cause; do
not change the check to pass.

**Its scope** is the board queries and the trigger of `herd.eagle`. When you change one of these, read it against
the request yourself and cover it with an integration test:

- the filter-options query and `bankEagleIds`: in `packages/service/test/standalone-schema.integration.spec.ts`;
- the columns that a trigger function compares, and which of the two comparisons of `board.on_eagle_change` a
  column is in (`02-flat-table-sync-and-triggers.md` 5.1): in
  `packages/service/test/source-triggers/source-changes.ts`, which has one entry for each column.

### 3.2 The list checks

`npm run check:api-lists` is also part of `npm run typecheck`. It runs three scripts that read source text
and need no build. They live with the skills that use them, under `.opencode/skills`:

| Script | Fails when |
|---|---|
| `check-board-filters.mjs` | A filter is missing from a place it must be listed: the normal form, the dependencies, the SQL conditions, the API schema, the metadata check's cases, or the test that sets every filter. |
| `check-api-enums.mjs` | An enum of `schema.graphql` and the constant object of the same name in the models hold different values. |
| `check-graphql-operations.mjs` | An operation of `schema.graphql` has no resolver, a resolver names no operation, or a resolver class is not in the module. |

## 4. Running the API service

Build it, then start it with `npm run start:service`. It reads its settings from the environment and no file, so set
them in the shell first:

| Variable | Meaning | Default |
|---|---|---|
| `HERD_PG_URL` | The address of the database the service reads. In production, a read replica. | required |
| `PORT` | The HTTP and WebSocket port. | 3000 |
| `HERD_PG_MAX_CONNECTIONS` | The size of the pool for queries. | 8 |
| `HERD_PG_STATEMENT_TIMEOUT_MS` | The longest a statement may run. | 30000 |
| `HERD_PG_ACQUIRE_TIMEOUT_MS` | The longest a query waits for a free connection. | 10000 |
| `HERD_BOARD_RESULT_LIMIT` | The most eagles one board result holds. | 10000 |

A wrong or missing setting stops the service at start, with a message that names each bad variable.

Once it runs:

| Address | Answers |
|---|---|
| `POST /graphql` | Queries. |
| WebSocket `/graphql` | Subscriptions, and the one mutation. |
| `GET /liveness` | That the process is up. |
| `GET /readiness` | That change polling works: the last poll succeeded and the service is not shutting down. Otherwise 503. |
| `GET /metrics` | The metrics, as text. |

The service only reads. It needs a database in which the database service has already installed the `board`
schema: five of its nine operations read `board` tables, and change polling reads `board.change_log`, so
without the schema every poll fails and the pod is never ready.

## 5. Running the database service

Build it with `npm run build:board-db`, then run `npm run start:board-db`. That command reads the settings from
the file `.env.local` in the repository root: copy `.env.local.example` to it and set the addresses. The service
brings every reality that has an address to the state `sql/migrations.json` describes, then stays up:
it drains the sync queue and cleans the change log.

| Variable | Meaning | Default |
|---|---|---|
| `HERD_BOARD_DB_PRIMARY_URL_OPR` | The primary database of the reality `opr`. | optional |
| `HERD_BOARD_DB_PRIMARY_URL_DRL` | The primary database of the reality `drl`. | optional |
| `HERD_BOARD_DB_PRIMARY_URL_SIM` | The primary database of the reality `sim`. | optional |
| `HERD_BOARD_DB_PORT` | The port of `/liveness`, `/readiness` and `/metrics`. | 3001 |
| `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` | How long a change-log row is kept, in milliseconds. At least one hour. | 10800000, three hours |
| `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` | How long a migration waits for a lock before it fails, in milliseconds. | 30000, 30 seconds |
| `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` | Eagles the initial build computes in one statement. | 500 |

What each setting does is in `docs/03-board-db-migrations-and-jobs.md` section 8.

At least one of the three addresses must be set. A reality without an address is not served.

**This service changes the database it is pointed at.** It creates the `board` schema, puts triggers on the
source tables, and on a first install builds the flat table while source writes wait. Never point it at a
database you are not allowed to change. See `docs/03-board-db-migrations-and-jobs.md`.

## 6. Tests

### 6.1 Unit tests

`npx vitest run` runs every `*.spec.ts` under `packages/*/test` except the integration tests. The tests of
`packages/web` are beside its source and run with `npm run test:web`. The unit tests need no database. Three packages must be built first (section 1).

Most tests live at the same path under `test` as their source has under `src`.

`npx vitest run packages/service/test/board` runs one folder; `npx vitest` watches.

### 6.2 Integration tests

Files ending in `.integration.spec.ts`. They start the real services against a real database, one file at a
time.

- They read the database address from `HERD_PG_URL`. Without it they use
  `postgres://postgres@127.0.0.1:55433/postgres`.
- **They refuse a database that is not marked as the disposable test database.** Before they change anything they
  read the database's own comment, and stop unless it is `herd-disposable-test` and the database is not a
  replica. The one file that does not check, `database-query-fetcher.integration.spec.ts` of the API service,
  changes nothing.
- **On a marked database they destroy what is there.** Before each file, the tests of the two services and the
  client run
  `DROP SCHEMA ... CASCADE` on the schemas `board`, `herd`, `zoo` and `upstream`: the source tables
  themselves and all their data, not only the Board's own objects. Then they create the schemas again from a
  fixture. The tests of the database service also drop its two state tables,
  `public.board_db_migrations` and `public.board_db_migrations_lock`. The test of `packages/sql-migrations` drops
  only objects of its own, whose names begin with `sql_migrations_test`.
- **Run them only against a disposable database that nothing else uses.** Never put the mark on a database
  that holds anything worth keeping.
- `npm run test:integration` builds the API service first. The tests of the database service need
  `npm run build:board-db` as well.
- To run those of one package: `npx vitest run --config vitest.integration.config.ts packages/board-db`.

### 6.3 The load test

The folder `performance/` holds the load test: seven k6 scenarios, a generator for source data, a writer that
changes source rows and a runner that compares each run with a baseline. `performance/README.md` says what a
run needs and how to start one.

## 7. Before you hand a change over

1. `npx prettier --write --end-of-line auto <the files you changed>` (not `npm run format`, which
   rewrites the line endings of every file)
2. `npm run typecheck`
3. `npx vitest run`
4. If the change was made with a skill: the check script that skill names.
5. If the change touches SQL that the database runs, or what a client receives: the integration tests, on a
   disposable database.

## 8. Things that go wrong

| What you see | Why |
|---|---|
| The service starts and every GraphQL request fails on the schema. | The service was built with `tsc` alone. Use `npm run build:service`. |
| `npm run check:query-metadata` reports a column you already fixed. | Run alone, it reads the last build. Build the service again. Inside `npm run typecheck` the build is always new. |
| The type check passes and a tool under `tools/` breaks. | An export it reads from `dist` was removed or renamed. |
| A file shows every line as changed. | Its line endings were changed. Many files have Windows line endings; keep what the file has. |
| An integration test fails with an error that begins with `Refusing` and names the marked disposable Herd primary. | `HERD_PG_URL` names a database without the mark, or a replica. Point it at the disposable database. Do not add the mark to make the test pass. |
| Every integration test fails to connect. | No database runs at `HERD_PG_URL`. Start one (1.1). |
| The database service starts, applies nothing, and its jobs fail on missing `board` objects. | The schemas were dropped by hand and the state table was not. Run `npm run db:reset`, then install again (1.1). |
