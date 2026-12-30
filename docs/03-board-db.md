# The database service: how `board-db` is designed

This document explains the design of `packages/board-db`: the service that installs the board schema and
runs its two recurring jobs. Read `01-overview.md` first.

The SQL it installs (the flat row, the sync function, the triggers) is described in `02-board-database.md`.
The initial build is in
[decision 002](decisions/002-initial-build-is-a-migration-that-locks-source-writes.md). They are not repeated
here.

> **Names.** Every name in `backticks`, and every name in a diagram, is a name in the code and is translated
> when the document moves to the actual repository.
> A line marked **To fill in the actual repo** describes something that exists only there.

## 1. The problem

The Board needs two things done to each database, and none of the existing parts can do them:

- **Someone must install and upgrade the `board` schema.** That takes a connection that may create tables,
  functions and triggers on the primary database.
- **Someone must drain the sync queue and trim the change log.** Both are writes, and both must keep running.

Who cannot do it:

- **The Board API service** is connected to a read replica. It cannot write.
- **The replicator** is many pods of several kinds. A timer inside it would run many times over.
- **A migration tool that runs at another service's start** applies migrations but runs no jobs afterwards.

So there is one small service whose only work is the database: `board-db`. It is the only owner of the
`board` schema and of what the Board puts on the source tables (the triggers and the indexes). The API service
stays read-only.

## 2. The design in one picture

```mermaid
flowchart TD
  MAIN[main.ts] --> APP[AppModule]
  APP --> DBM[DatabaseModule]
  DBM --> CFG[loadBoardDbConfig]
  DBM --> POOLS[one pool for each reality]
  DBM -->|1. onModuleInit, one reality after another| MIG[BoardMigrations]
  MIG -->|one transaction, Knex| DB[(primary database of a reality)]
  DBM -->|2. onApplicationBootstrap| JOBS[BoardJobs, for each reality]
  JOBS --> DRAIN[queue drain, every second]
  JOBS --> CLEAN[change-log cleanup, every hour]
  DRAIN --> DB
  CLEAN --> DB
  JOBS --> MET[metrics]
  MAIN -->|3. listen| HTTP[liveness, readiness, metrics]
  MET --> HTTP
```

The service does two things for each reality, in this order: **migrate**, then **run the jobs**. Its only HTTP
paths are `/liveness`, `/readiness` and `/metrics`.

**The service checks nothing.** It does not look at the installed triggers, the flat rows or the queue's
content, and it reports no such state. What it reports is in section 6.

## 3. The process and its start-up order

**Code:** `src/main.ts`, `src/app/app.module.ts`, `src/app/database.module.ts`.

The service is a NestJS application on Fastify, built as `packages/service` is. The parts both services need
(the pool factory, the metrics registry, the metrics controller, `getErrorInfo`) are copied, not shared.
The code that migrates a database is not part of the service: it is the package `packages/sql-migrations`
(4.5), which knows nothing about the Board.

### 3.1 The order

1. **Read the configuration** (`loadBoardDbConfig`) and create one pool for each reality that has an address.
2. **Migrate** (`BoardMigrations.onModuleInit`): every reality, one after another.
3. **Start the jobs** (`BoardJobs.onApplicationBootstrap`). Nest calls it only after every
   `onModuleInit` passed, so no job runs on a database that was not migrated.
4. **Listen.** From here `/liveness` and `/readiness` answer `{"status":"ok"}`.

### 3.2 Failing at start ends the process

An invalid configuration or a failed migration fails the start: the service logs `Service startup failed`,
closes what it opened and ends with exit code 1. The platform restarts the pod, and the restart tries again.

A failure in one reality stops all of them, because it ends the process.

### 3.3 After the start, nothing ends the process

A job that fails is logged and counted, and runs again at its next interval (section 5). The service keeps
running and keeps answering its health paths.

### 3.4 Shutdown

The jobs are stopped, then the pools are closed. A statement that is running is not cancelled: closing the
pool waits for it, so the process ends when that statement returns. An error that arrives after the stop is
ignored.

## 4. Migrating

**Code:** `packages/sql-migrations`, `src/database/migrations/`, `sql/migrations/`, `sql/migrations.json`.

### 4.1 The SQL is the rendered board kit

`sql/migrations/` holds one folder for each migration, with an `up.sql` and a `down.sql`. The folders are the
output of the board kit (`migrations-opencode/board-kit`, `render.mjs` with `names.herd.json`). The kit holds
the SQL once, as templates in which every source table and column is a placeholder, and the names file gives
the name each one has in this repository's database.

**How the SQL is changed.** The service applies a migration once for each database, by its name. It does not
look at the SQL of a migration it has applied. This gives two cases:

| Has a database outside the tests applied the migration? | How it is changed |
|---|---|
| No. This is the state today. | The template is changed and rendered again, and the rendered folders replace those of `sql/migrations/`. A rendered folder is never edited by hand. |
| Yes | The applied migration is never changed again: a changed folder would change nothing in that database, and nothing would report it. The change is a new migration: a new template folder, its name at the end of `MIGRATIONS` in `render.mjs`, and a new line in `sql/migrations.json` (4.2). |

Every operation, with its steps, checks and tests, is in `docs/12-changing-the-board-sql.md`. The exact
steps of the first case are the skills `change-board-sql` and `add-flat-row-column` (`.opencode/skills`).

**To fill in the actual repo:** the steps of the second case. They are not written and were never done. What
is known: a new migration that changes a function holds the whole function again, and its `down.sql` holds
the whole old one; a new column of the flat row also needs a way to give the rows that exist their value,
either through the sync queue or under a lock on the source tables.

### 4.2 The file that says which state each migration must have

`sql/migrations.json` lists every migration with the state it must be in, `up` or `down`:

```json
[
  { "name": "1796256000000_board_schema", "state": "up" },
  { "name": "1796256000001_board_tables", "state": "up" }
]
```

- The file is committed, so a change to it is reviewed and deployed like code. It applies to every reality.
- It must list every folder of `sql/migrations/` once, in order. A missing, extra, repeated or misplaced name
  fails the start (`loadMigrationsConfig` of `@herd/sql-migrations`).
- A new migration is a new folder and a new line with the state `up`.
- A migration is reverted by changing its state to `down` and deploying the service.

### 4.3 What a start does

For each reality, in **one transaction** (`BoardMigrations` calls `setMigrationStates` of
`@herd/sql-migrations`):

1. Read which migrations are applied.
2. Revert the applied migrations whose state is `down`, the last one first.
3. Apply the missing migrations whose state is `up`, in order.

A migration that is already in its state is skipped. Any failure rolls the whole transaction back, the reverts
included, and the service does not start.

Knex runs the files through a migration source of our own (`createKnexMigratorConfig` of
`@herd/sql-migrations`), which reads the two files of a folder. Knex records the applied migrations in `public.board_db_migrations` and its lock in
`public.board_db_migrations_lock`. They are in `public` because the first migration is the one that creates
the `board` schema.

Three things to know:

- **A first install is one transaction.** Source writes wait from the first migration that locks a source
  table (`board_source_indexes` where an index is missing, or else `board_source_triggers`) until the build
  and the indexes are committed.
- **Knex does not know which migration depends on which.** Whether reverting one from the middle of the list
  is safe depends only on what its `down.sql` does.
- **Two instances that start at the same moment are not coordinated on a first install or on a revert.** The
  second one fails its start and changes nothing, and its restart finds the work done. This was read from
  Knex's code and not tested.

### 4.4 Looking at the state, and failures

The service has no command to apply or revert one migration. The way to change the state of a migration is
`sql/migrations.json` and a start of the service, so the file and the database cannot disagree. A person can
still do it by hand with `psql`, as an edge case with rules of its own:
`docs/12-changing-the-board-sql.md` section 9.

To see what is applied in a reality, ask its primary database:

```sql
SELECT name, migration_time FROM public.board_db_migrations ORDER BY id;
```

**A failed migration** is reported as `Migration <name> failed (<up.sql or down.sql>): <the database error>`,
with the reality in front. Knex's own message, which holds the whole SQL file, is kept only as the cause.

### 4.5 The package `@herd/sql-migrations`

The migrating itself is a package of its own, `packages/sql-migrations`, so that another schema can be
installed the same way. It has no NestJS, no realities and no knowledge of the Board. It is given a location:

| Field of `MigrationsLocation` | Value in this service (`BOARD_MIGRATIONS_LOCATION`) |
|---|---|
| `migrationsDirectory` | `sql/migrations` |
| `migrationsConfigFile` | `sql/migrations.json` |
| `migrationsStateTable` | `board_db_migrations` |
| `migrationsStateSchema` | `public` |

It exports two functions:

| Function | What it does |
|---|---|
| `loadMigrationsConfig(location)` | Reads the configuration file and fails when it does not list every migration folder once, in order (4.2). |
| `setMigrationStates(database, location, migrationsConfig)` | Puts every migration in the state the configuration gives it: does the three steps of 4.3 in one transaction and returns the names it reverted and applied. |

How to use the package in another service is in its own `README.md`.

The package has its own tests, with two small migrations of its own (`packages/sql-migrations/test`). The
tests of this service cover the Board's SQL: its `up.sql` and `down.sql` files and the built board.

**A second service that uses the package** gives its own location, with its own migrations state table. Two services
that share one migrations state table would each see the other's migrations as missing files.

## 5. The jobs

**Code:** `src/database/jobs/`.

`BoardJobs` runs two jobs for each reality:

| Job (`name`) | Statement | Rows for each run (`maxRows`) | Interval |
|---|---|---|---|
| `sync queue drain` | `board.sync_queued_eagles` | 500 | 1 second |
| `change-log cleanup` | `board.delete_expired_change_log_rows` | 10,000 | 1 hour |

- **Each job runs once at start, then on its interval.** The interval is counted from the end of a run.
- **A run that handled at least `maxRows` rows is repeated at once,** because more is waiting. The drain
  can return more than that: it takes every queue row of the eagles it syncs.
- **The cleanup deletes rows older than the retention.** The retention is a setting,
  `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS`, three hours unless set otherwise. How short it may be is
  explained in `10-change-impact.md`.
- **After every drain the state of the queue is read** and written to the metrics (section 6).
- **A failed run is logged** with the job's name and the reality, counted, and tried again at the next
  interval.
- **Each job and each reality runs by itself.** A slow or failing cleanup does not hold the drain, and one
  reality does not hold another.

The board kit has the same two jobs for the replicator (`replicator/board-maintenance.ts`). Two things differ:
the drain runs every second here and every five seconds in the kit, and the retention is passed here and is
the SQL function's default, one day, in the kit.

## 6. Health and metrics

**Code:** `src/api/http/`, `src/common/metrics/`.

`GET /liveness` and `GET /readiness` both answer `{"status":"ok"}`. The service listens only after every
reality was migrated, so readiness means "migrated and listening". A slow or failing queue does not change
it: that is for an alert on the metrics.

`GET /metrics` serves the metrics of the Node process and four of the service, each with the label `reality`:

| Metric | Meaning |
|---|---|
| `board_db_sync_queue_rows` | Rows in the queue after the last run of the drain. |
| `board_db_sync_queue_failed_rows` | Rows whose sync failed at least once. |
| `board_db_sync_queue_oldest_waiting_seconds` | Age of the oldest row that has not failed; 0 when none waits. |
| `board_db_job_failures_total` | Failed runs of a job. The label `job` says which. |

The three queue metrics are written after each run of the drain that passed. While the drain fails they do
not move; the failure counter covers that case. While a run waits for the lock of an eagle that another
transaction holds, they do not move either and nothing is counted (section 10).

The log lines are: the migrations reverted and applied for each reality, the start and the stop of the jobs,
each failed run, and the start of the service or its failure.

**To fill in the actual repo:** the logging library and the metrics service that replace the Nest `Logger`
and `prom-client`.

## 7. One pod, every reality, no leader

There are three realities (`REALITIES`: `opr`, `drl`, `sim`), each with its own primary database. One pod
handles all of them.

- **One pool for each reality** (`createDatabasePool`), with at most two connections (`MAX_CONNECTIONS`): one
  for each job.
- **A reality with no address is not served.** `HERD_BOARD_DB_PRIMARY_URL_OPR`, `_DRL` and `_SIM` are each
  optional. At least one must be set.

**No leader election.** The service runs as one pod, so there is one drain for each reality and nothing has to
choose a leader. During a rollout the old and the new pod overlap, and that is safe for the jobs: both SQL
functions take their rows with `FOR UPDATE SKIP LOCKED`. For the migrations see 4.3.

## 8. Configuration

**Code:** `src/config/`.

| Variable | Meaning | Default |
|---|---|---|
| `HERD_BOARD_DB_PRIMARY_URL_OPR`, `_DRL`, `_SIM` | The primary database of each reality. | none; at least one is required |
| `HERD_BOARD_DB_PORT` | The port of the three HTTP paths. | 3001 |
| `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` | Milliseconds a change-log row is kept before the cleanup deletes it. At least 3600000, one hour. | 10800000, three hours |
| `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` | Milliseconds a migration waits for a lock on a table that is in use, before it fails. The service sets it as `lock_timeout` on the migration transaction. | 30000, 30 seconds |
| `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` | Eagles the initial build computes in one statement. The service sets it as `board.eagles_per_build_chunk` on the migration transaction, where `board_initial_build` reads it. | 500 |

An invalid value fails the start with the name of the variable.

## 9. How the code is divided

| Folder or file | What it holds |
|---|---|
| `src/main.ts` | Creates the application, listens, and ends the process when the start fails. |
| `src/app` | The two modules. `DatabaseModule` creates the configuration, the pools, the migrations and the jobs, and closes the pools at shutdown. |
| `src/config` | The variables, their checks, and the configuration made from them. |
| `src/database` | The pool factory and its settings. |
| `src/database/migrations` | `BoardMigrations`, which migrates each reality at start and names the reality in a failure, and `BOARD_MIGRATIONS_LOCATION`: the SQL folders, `sql/migrations.json` and the migrations state table. |
| `packages/sql-migrations` | Not in this package. The reading of the configuration file, the migration source for Knex, and the reverts and applies in one transaction (4.5). |
| `src/database/jobs` | `BoardJobs`: the two jobs, their runs for each reality, their errors and their metrics. |
| `src/api/http` | The health paths and the metrics path. |
| `src/common` | The metrics and `getErrorInfo`. |
| `sql` | The migrations and `migrations.json`. |

## 10. What the design costs

- **One pod is a single point.** While it is down or restarting, nothing drains the queue or trims the change
  log. Queued eagles stay stale on the boards until it is back. Changes that sync inside the writer's
  transaction are not affected.
- **A failure at start in one reality stops all of them.**
- **Nothing reports a broken install.** When the source tables are replaced and the triggers are gone, the
  service keeps answering `ok` and its metrics show an empty queue. See `08-not-built.md`.
- **The drain calls the database every second for each reality,** also when the queue is empty.
- **The drain waits for an eagle that another transaction is syncing,** for as long as that transaction is
  open. There is no timeout on purpose: a long write by the replicator must not fail the drain. A transaction
  that never ends therefore stops the drain of its reality with no error, no count and no change in the
  metrics.
- **A job statement is not cancelled at shutdown.** The pod's termination time must allow for one full run.
- **A first install holds source writes** for the whole build (4.3).

## 11. Changing this code

- **A new job:** add a `BoardJob` to the list that `createBoardJobs` returns (`create-board-jobs.ts`). Its
  statement names `:maxRows`, with the value in the job's `parameters`, and returns a column named
  `"handledRows"`. A third job
  makes three runs for each reality against two connections (`MAX_CONNECTIONS`), so a run can then wait for a
  connection.
- **A new reality:** add it to `REALITIES`, add its variable to `boardDbEnvironmentSchema`, and add it to
  `urlByReality` in `loadBoardDbConfig`.
- **A new migration, or any change to the SQL:** `docs/12-changing-the-board-sql.md`.
- **A new setting of a job:** follow `changeLogRetentionMs`, from the variable to the `parameters` of the
  change-log cleanup in `createBoardJobs`, and to the named parameter in its statement. Each job is given
  only its own parameters.
