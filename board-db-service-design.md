# Eagles database service (`board-db`) — design

**Status:** describes what is built in `packages/board-db` as of 2026-12-29.

## 1. Summary

`board-db` owns the `board` schema and everything the Board puts on the source tables. For each reality it does
two things, in this order:

1. **Migrate** — bring the database to the state `sql/migrations.json` describes. If this fails, the service
   does not start.
2. **Run the jobs** — drain the eagle sync queue every second and delete expired change-log rows every hour.

A _reality_ is one of the three databases: `opr`, `drl`, `sim`. One process serves all three.

## 2. Shape of the service

The service is built on the same stack as `packages/service`: NestJS on Fastify, a zod configuration loader, the
Nest `Logger`, a `prom-client` registry and Knex. Parts taken from `packages/service` are duplicated, not shared:
the database pool factory, the metrics registry, the metrics controller and `getErrorInfo`. The migrating is
not in the service: it is the package `packages/sql-migrations`, which is given the SQL folders, the
configuration file and the history table, and knows nothing about the Board.

| Area          | Where                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------- |
| Start         | `src/main.ts`, `src/app/app.module.ts`, `src/app/database.module.ts`                            |
| Configuration | `src/config/`                                                                                   |
| Migrations    | `packages/sql-migrations`, `src/database/migrations/`, `sql/migrations/`, `sql/migrations.json` |
| Jobs          | `src/database/jobs/`                                                                            |
| HTTP          | `src/api/http/`: `GET /liveness`, `GET /readiness`, `GET /metrics`                              |
| Command line  | `src/knexfile.ts`                                                                               |

### Configuration

| Variable                                        | Meaning                                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `HERD_BOARD_DB_PRIMARY_URL_OPR`, `_DRL`, `_SIM` | The primary database of each reality. Each is optional; at least one is required. A reality with no URL is not served.    |
| `HERD_BOARD_DB_PORT`                            | HTTP port, 3001 by default.                                                                                               |
| `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS`         | Milliseconds a change-log row is kept before the cleanup deletes it, 10800000 (three hours) by default. At least 3600000. |

Each served reality gets one Knex pool of two connections.

### Start order

1. Nest creates the module. `DatabaseMigrations.onModuleInit` migrates every served reality, one after another.
   An error here fails the start: the process logs "Service startup failed" and exits with code 1.
2. `BoardJobs.onApplicationBootstrap` starts the jobs. Nest calls it only after every
   `onModuleInit` has passed, so the jobs never run on a database that was not migrated.
3. The service listens. `/liveness` and `/readiness` answer `{"status":"ok"}`; readiness therefore means
   "migrated and listening".

On shutdown the jobs stop, then the pools close.

## 3. Migrations

### The SQL

`sql/migrations/` holds one folder per migration, each with `up.sql` and `down.sql`. The folders are the output of
the board kit (`migrations-opencode/board-kit`, `render.mjs` with `names.herd.json`) and are not edited by hand.
A change to the SQL is made in the kit and rendered again.

Knex runs them through a custom migration source (`sql-migration-source.ts` of `packages/sql-migrations`), which reads the two files of a
folder. Knex keeps its history in `public.board_db_migrations` and its lock in
`public.board_db_migrations_lock`; they are in `public` because the first migration creates the `board` schema.
The schema is set in the migrator configuration, so it does not depend on the role's `search_path`.

### The configuration file

`sql/migrations.json` lists every migration with the state it must be in:

```json
[
  { "name": "1796256000000_board_schema", "state": "up" },
  { "name": "1796256000001_board_tables", "state": "up" }
]
```

- The file is committed, so a change is reviewed and deployed like code. It applies to all realities.
- It must list every folder of `sql/migrations/` once, in order. A missing, extra, repeated or misplaced name
  fails the start.
- A new migration is added as a new folder plus a new line with state `up`.
- To revert a migration, its state is changed to `down` and the service is deployed.

### What the start does

For each reality, in **one transaction**:

1. Read which migrations are applied.
2. Revert the applied migrations whose state is `down`, the last one first (`migrate.down({ name })`).
3. Apply the missing migrations whose state is `up`, in order (`migrate.up({ name })`).

A migration that is already in the wanted state is skipped. Any failure rolls back the whole transaction,
including the reverts, and on a first start also Knex's history table; the service then does not start.

Two properties to know:

- **A first install is one transaction.** Source writes wait from the migration that adds the triggers until the
  build and the indexes commit. This is accepted.
- **Knex checks no dependencies between migrations.** Whether reverting one from the middle of the list is safe
  depends only on what its `down.sql` does.
- **Two instances that start at the same moment are not coordinated on a first install or on a revert.** Read
  from Knex's code, not tested: on a first install both try to create the history table, and on a revert the
  second instance runs the same `down.sql` after the first. In both cases the second instance fails its start
  and changes nothing; its restart finds the work done. Applying migrations to a database that already has a
  history is coordinated by Knex's lock.

### Command line

`src/knexfile.ts` is a knexfile for Knex's own command line. It holds one environment per reality, each with the
same migration source and history table as the service, and reads the same variables. `--env` selects the
reality and is required.

```bash
npx knex migrate:list --env opr --knexfile dist/knexfile.js
npx knex migrate:down 1796256000013_board_finish_build --env opr --knexfile dist/knexfile.js
npx knex migrate:up 1796256000013_board_finish_build --env opr --knexfile dist/knexfile.js
```

Locally, `npm run knex:board-db -- migrate:list --env opr` runs the same with `.env.local`.

- Each command runs one migration in its own transaction.
- A reality whose URL is not set fails with the name of the missing variable.
- **The configuration file is the lasting state; the command line is for immediate action.** A migration reverted
  by hand is applied again at the next start while the file still says `up`. To make it last, change the file too.
- The service keeps running during a command. Reverting a migration the jobs depend on makes them log and count
  errors until it is applied again.

## 4. Jobs

`BoardJobs` runs the two jobs of the board kit's timer (`replicator/board-maintenance.ts`) for each served
reality. It is written as one class of this repository, not as a copy of the kit's file.

| Job                | Statement                              | Interval                  | Rows a run  |
| ------------------ | -------------------------------------- | ------------------------- | ----------- |
| Queue drain        | `board.sync_queued_eagles`             | 1 second (the kit uses 5) | 500 rows    |
| Change-log cleanup | `board.delete_expired_change_log_rows` | 1 hour                    | 10,000 rows |

- Each job runs once at start, then on its interval. A run that handled at least that many rows means more is waiting, so the job repeats at
  once.
- After every drain the state of the queue is read and written to the metrics.
- A failing job is logged with its reality and tried again at its next interval. The service keeps running.
- Both SQL functions take their rows with `FOR UPDATE SKIP LOCKED`, so two instances draining the same database
  are safe. There is no leader lock.
- Shutdown cancels the next run, and an error that arrives after shutdown is ignored. A job does not wait
  for a statement in flight, but closing the pool does: the process ends when that statement returns.

## 5. Logging and metrics

Logging is the Nest `Logger` with object messages, as in `packages/service`. Errors are logged with
`getErrorInfo` (name, message, code, cause, stack). The log lines are: the migrations result for each reality,
the start and stop of the jobs, each failed job, and the start or its failure.

`GET /metrics` serves the Node process metrics and four metrics labelled by `reality`:

| Metric                                       | Meaning                                                      |
| -------------------------------------------- | ------------------------------------------------------------ |
| `board_db_sync_queue_rows`                   | Rows in the queue after the last drain                       |
| `board_db_sync_queue_failed_rows`            | Rows whose sync failed at least once                         |
| `board_db_sync_queue_oldest_waiting_seconds` | Age of the oldest row that has not failed; 0 when none waits |
| `board_db_job_failures_total`                | Failed runs of a job; the label `job` says which             |

The gauges are set after a successful drain, so they do not move while the drain fails; the failure counter
covers that case.

## 6. Decisions

| Decision                                                      | Reason                                                                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Knex runs the migrations                                      | It is the tool this project already uses; no migration runner of our own.                                                                                           |
| One process for the three realities                           | Owner decision.                                                                                                                                                     |
| Duplicate shared parts of `packages/service`                  | Owner decision. The migrating is the exception: the owner decided on 2026-12-30 to make it a package, `@herd/sql-migrations`, so that it is not only for the Board. |
| The SQL is the rendered board kit, unedited                   | It is the SQL that was tested and run in production.                                                                                                                |
| One transaction for the reverts and applies of a start        | A failed start changes nothing.                                                                                                                                     |
| Knex's own command line for manual commands                   | No command code of our own.                                                                                                                                         |
| Readiness stays "migrated and listening"                      | A slow queue is an alert on the metrics, not a reason to take the pod out.                                                                                          |
| The eagle entity's `updatedAt` is not watched by the triggers | Accepted: a write that changes only `updatedAt` logs no change. `tools/sql/verify-board-query-metadata.mjs` exempts the column.                                     |

## 7. Not built

- Counters of rows synced and deleted, and a job label on the failure counter: the kit's timer reports neither.
- The service test fixture (`packages/service/test/fixtures/herd-fixture.ts`) and `scripts/database.mjs` do not go
  through `board-db`: they run the `up.sql` of every migration that `sql/migrations.json` marks `up`, directly.
