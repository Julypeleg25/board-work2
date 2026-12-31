# Development

This document says how to build, run and test the code, and what to run before handing a change over.

> A line marked **To fill in the actual repo** describes something that exists only there. The stand-in
> repository has its own local database scripts (`scripts/`, `db/`); they do not go to the actual repo and
> are not described here.

## 1. What you need

- Node.js 20 or newer.
- `npm install` at the repository root. The repository is one npm workspace; there is no install step for a
  single package.
- A PostgreSQL database, only for running a service or the integration tests. Building, type checking and
  the unit tests need none. The unit tests do need `packages/models` and `packages/utils` built, because the
  other packages import them as built packages: `npm test` builds the two first. `npx vitest run` alone does
  not, and then runs against the last build. The unit test of the database service's migrations also imports
  `packages/sql-migrations` as a built package, which `npm test` does not build: run `npm run build:board-db`
  once before it.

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
- **Before removing or un-exporting anything in the service, search `tools/` and `loadtest/` too.** The
  metadata check reads `EAGLE_BOARD_ROW_COLUMN`, `GROUP_FIELDS`, `SORT_FIELDS` and `EAGLE_ENTITY_DATA_SQL`
  from `dist`. The compiler does not know about these readers.

## 3. The commands

Run all of them from the repository root.

| Command | What it does | Needs a database |
|---|---|---|
| `npm run typecheck` | Compiles every package but `packages/web`, and the tests of all but the client and web, then runs the metadata check and the list checks (3.2). | No |
| `npx vitest run` | The unit tests of every package. | No |
| `npm run build:service` | Builds `models`, `utils` and the API service, and copies the schema. | No |
| `npm run build:board-db` | Builds the database service. | No |
| `npm run check:query-metadata` | The metadata check alone. Build the service first. | No |
| `npm run format` | Prettier, over the whole repository. It writes Unix line endings into files that have Windows ones; see `docs/06-conventions.md` section 7. | No |
| `npm run test:integration` | Builds the API service and runs every integration test. It does not build the database service: run `npm run build:board-db` first for that package's tests. | **Yes** |
| `npm run start:service` | Starts the built API service. | Yes |

### 3.1 The metadata check

`npm run check:query-metadata` is part of `npm run typecheck`. It runs no SQL. It reads the built service and
the migration files, and fails when:

- a board or count statement reads a flat-row column that the query's dependencies do not declare;
- the flat row's columns differ between the table, the sync function's insert and update lists,
  `board.changed_fields`, and the service's `EAGLE_BOARD_ROW_COLUMN`;
- `board.on_eagle_change` does not watch an eagle column that the sync or the entity data reads.

A failure here is a real defect, the kind that makes a board go stale without any error. Fix the cause; do
not change the check to pass.

### 3.2 The list checks

`npm run check:api-lists` is also part of `npm run typecheck`. It runs three scripts that read source text
and need no build. They live with the skills that use them, under `.opencode/skills`:

| Script | Fails when |
|---|---|
| `check-board-filters.mjs` | A filter is missing from a place it must be listed: the normal form, the dependencies, the SQL conditions, the API schema, the metadata check's cases, or the test that sets every filter. |
| `check-api-enums.mjs` | An enum of `schema.graphql` and the constant object of the same name in the models hold different values. |
| `check-graphql-operations.mjs` | An operation of `schema.graphql` has no resolver, a resolver names no operation, or a resolver class is not in the module. |

## 4. Running the API service

Build it, then start it with its settings in the environment:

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

**To fill in the actual repo:** which database a developer points `HERD_PG_URL` at.

## 5. Running the database service

Build it with `npm run build:board-db`, then run `npm run start:board-db`, which reads `.env.local`. The
service brings every reality that has an address to the state `sql/migrations.json` describes, then stays up:
it drains the sync queue and cleans the change log.

| Variable | Meaning | Default |
|---|---|---|
| `HERD_BOARD_DB_PRIMARY_URL_OPR` | The primary database of the reality `opr`. | optional |
| `HERD_BOARD_DB_PRIMARY_URL_DRL` | The primary database of the reality `drl`. | optional |
| `HERD_BOARD_DB_PRIMARY_URL_SIM` | The primary database of the reality `sim`. | optional |
| `HERD_BOARD_DB_PORT` | The port of `/liveness`, `/readiness` and `/metrics`. | 3001 |
| `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` | Milliseconds a change-log row is kept before the cleanup deletes it. At least 3600000, one hour. | 10800000, three hours |
| `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` | Milliseconds a migration waits for a lock on a table that is in use, before it fails. The service sets it as `lock_timeout` on the migration transaction. | 30000, 30 seconds |
| `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` | Eagles the initial build computes in one statement. The service sets it as `board.eagles_per_build_chunk` on the migration transaction, where `board_initial_build` reads it. | 500 |

At least one of the three addresses must be set. A reality without an address is not served.

**This service changes the database it is pointed at.** It creates the `board` schema, puts triggers on the
source tables, and on a first install builds the flat table while source writes wait. Never point it at a
database you are not allowed to change. See `docs/03-board-db.md`.

## 6. Tests

### 6.1 Unit tests

`npx vitest run` runs every `*.spec.ts` under `packages/*/test` except the integration tests. They need no
database. They need `packages/models` and `packages/utils` built, which `npm test` does first, and `packages/sql-migrations` built, which `npm run build:board-db` does. Most tests live at the same path under `test` as their source has under `src`; see `06-conventions.md` section 2 for the shared specs.

`npx vitest run packages/service/test/board` runs one folder; `npx vitest` watches.

### 6.2 Integration tests

Files ending in `.integration.spec.ts`. They start the real services against a real database, one file at a
time.

- They read the database address from `HERD_PG_URL`. Without it they use
  `postgres://postgres@127.0.0.1:55433/postgres`.
- **They refuse a database that is not marked as the disposable test database.** The fixtures of both
  packages read the database's own comment and stop unless it is `herd-disposable-test` and the database is
  not a replica.
- **On a marked database they destroy what is there.** Before each file they run
  `DROP SCHEMA ... CASCADE` on the schemas `board`, `herd`, `zoo` and `upstream`: the source tables
  themselves and all their data, not only the Board's own objects. Then they create the schemas again from a
  fixture.
- **Run them only against a disposable database that nothing else uses.** Never put the mark on a database
  that holds anything worth keeping.
- `npm run test:integration` builds the API service first. The tests of the database service need
  `npm run build:board-db` as well.
- To run those of one package: `npx vitest run --config vitest.integration.config.ts packages/board-db`.

**To fill in the actual repo:** how a developer gets a disposable database for these tests, and whether they
run in the build pipeline.

### 6.3 The load test

The folder `loadtest/` holds the load test: scenarios in `scenarios.mjs`, the runner in `run-matrix.mjs`,
and the k6 script in `k6/board-load.js`. It needs an environment of its own.

**To fill in the actual repo:** where it runs, how it is started, and what result counts as a pass. One line
in `loadtest/k6/lib/systems.js` still sends an old field name to a comparison system whose schema is not in
this repository.

## 7. Before you hand a change over

1. `npx prettier --write --end-of-line auto <the files you changed>` (not `npm run format`: see
   `docs/06-conventions.md` section 7)
2. `npm run typecheck`
3. `npx vitest run`
4. If the change was made with a skill: the check script that skill names.
5. If the change touches SQL that the database runs, or what a client receives: the integration tests, on a
   disposable database. If you could not run them, say so. A change to a migration that was never executed
   anywhere is not finished.

## 8. Things that go wrong

| What you see | Why |
|---|---|
| The service starts and every GraphQL request fails on the schema. | The service was built with `tsc` alone. Use `npm run build:service`. |
| The metadata check reports a column you already fixed. | It reads `dist`. Build the service again. |
| The type check passes and a tool under `tools/` or `loadtest/` breaks. | An export it reads from `dist` was removed or renamed. |
| A file shows every line as changed. | Its line endings were changed. Many files have Windows line endings; keep what the file has. |
| An integration test fails on a missing table or trigger. | The database is not the disposable one the tests expect, or an earlier run was stopped half way. Start from a fresh database. |
