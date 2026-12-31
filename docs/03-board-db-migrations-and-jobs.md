# The database service: how `board-db` is designed

This document explains the design of `packages/board-db`: the service that installs the board schema and
runs its two recurring jobs. Read `01-architecture-overview.md` first.

The SQL it installs (the flat row, the sync function, the triggers) is described in `02-flat-table-sync-and-triggers.md`.
The initial build is in
[decision 001](decisions/001-initial-build-locks-source-writes.md). They are not repeated
here.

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
  DBM -->|2. onApplicationBootstrap| REPORT[SourceTablesReport, every minute]
  DRAIN --> DB
  CLEAN --> DB
  REPORT --> DB
  REPORT --> MET
  JOBS --> MET[metrics]
  MAIN -->|3. listen| HTTP[liveness, readiness, metrics]
  MET --> HTTP
```

The service does two things for each reality, in this order: **migrate**, then **run the jobs**. Its only HTTP
paths are `/liveness`, `/readiness` and `/metrics`.

**The service checks one thing while it runs:** every minute it counts the triggers and the source indexes
that are missing, and reports them. It does not look at the flat rows or the queue's content. What it
reports is in section 6.

## 3. The process and its start-up order

**Code:** `src/main.ts`, `src/app/app.module.ts`, `src/app/database.module.ts`.

The service is a NestJS application on Fastify, built as `packages/service` is. The parts both services need
(the pool factory, the metrics registry, the metrics controller, `getErrorInfo`) are copied, not shared.
The code that migrates a database is not part of the service: it is the package `packages/sql-migrations`
(4.5), which knows nothing about the Board.

### 3.1 The order

1. **Read the configuration** (`loadBoardDbConfig`) and create one pool for each reality that has an address.
2. **Migrate** (`BoardMigrations.onModuleInit`): every reality, one after another.
3. **Start the jobs and the source tables report** (`BoardJobs` and `SourceTablesReport`, each in
   `onApplicationBootstrap`). Nest calls it only after every `onModuleInit` passed, so neither runs on a
   database that was not migrated.
4. **Listen.** From here `/liveness` and `/readiness` answer `{"status":"ok"}`.

### 3.2 Failing at start ends the process

An invalid configuration or a failed migration fails the start: the service logs `Service startup failed`,
closes what it opened and ends with exit code 1. The platform restarts the pod, and the restart tries again.

A failure in one reality stops all of them, because it ends the process. It does not undo the others: the
realities are migrated one after another, in the order `opr`, `drl`, `sim`, each in a transaction of its own
that is committed before the next begins. When the second fails, the first is already migrated and the third
is untouched, and they stay in different states until a start succeeds.

### 3.3 After the start, nothing ends the process

A job that fails is logged and counted, and runs again at its next interval (section 5). The service keeps
running and keeps answering its health paths.

### 3.4 Shutdown

The jobs are stopped, then the pools are closed. A statement that is running is not cancelled: closing the
pool waits for it, so the process ends when that statement returns. An error that arrives after the stop is
ignored.

## 4. Migrating

**Code:** `packages/sql-migrations`, `src/database/migrations/`, `sql/migrations/`, `sql/migrations.json`.

### 4.1 Where the SQL is written

`sql/migrations/` holds one folder for each migration, with an `up.sql` that applies it and a `down.sql`
that reverts it. This is the only place the board SQL is written.

**How the SQL is changed.** The service applies a migration once for each database, by its name. It does not
look at the SQL of a migration it has applied. This gives two cases:

| Has a database outside the tests applied the migration? | How it is changed |
|---|---|
| No | The files of the migration are changed. |
| Yes | The applied migration is never changed again: a changed folder would change nothing in that database. The change is a new migration: a new folder and a new line in `sql/migrations.json` (4.2). |

Every operation, with its steps, checks and tests, is in `packages/board-db/docs/10-board-sql-migration-procedures.md`. The exact
steps of the first case are the skills `change-board-sql` and `add-flat-row-column` (`.opencode/skills`).

**The second case in short:** a new migration that changes a function holds the whole function again, and its `down.sql` holds
the whole old one; a new column of the flat row also needs every flat row computed again, which the
migration does itself by calling `board.rebuild_blocking_source_writes`, as `board_source_triggers` does (4.6).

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
- A migration is applied again by raising its `timesApplied` and deploying the service:

  ```json
  { "name": "1796256000012_board_source_triggers", "state": "up", "timesApplied": 2 }
  ```

  A line without `timesApplied` means 1. Each database remembers the number it last applied for each
  migration. A start that finds a higher number in the file reverts that migration and applies it again; a
  start with the same number does nothing, and neither does a start with a lower number: the number only
  goes up, and a lower one is ignored with no error. A database that never had the migration applies it once
  and remembers the number of the file. The Board uses this after the source tables were replaced (4.6).

### 4.3 What a start does

For each reality, in **one transaction** (`BoardMigrations` calls `setMigrationStates` of
`@herd/sql-migrations`):

1. Read which migrations are applied, and how many times each. Before the read, every start makes sure the
   two tables of the migrations state exist and that the state table has its column `times_applied`
   (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`). It does so also when there is nothing to migrate.
2. Revert the applied migrations whose state is `down`, and those whose `timesApplied` in the file is
   higher than in the database, the last one first.
3. Apply the migrations whose state is `up` and that are missing or were just reverted, in order.

A migration that is already in its state is skipped. Any failure rolls the whole transaction back, the reverts
included, and the service does not start.

Knex runs the files through the package's own migration source (`createKnexMigratorConfig` of
`@herd/sql-migrations`), which reads the two files of a folder. Knex records the applied migrations in `public.board_db_migrations` and its lock in
`public.board_db_migrations_lock`. The package adds one column to Knex's table, `times_applied`. They are in `public` because the first migration is the one that creates
the `board` schema.

Three things to know:

- **A first install is one transaction.** Source writes wait from the first migration that locks a source
  table (`board_source_indexes` where an index is missing, or else `board_source_triggers`) until the build
  and the indexes are committed.
- **Knex does not know which migration depends on which.** Whether reverting one from the middle of the list
  is safe depends only on what its `down.sql` does.
- **Two instances that start at the same moment are not coordinated by the service.** The second one either
  waits for the first and then finds nothing to do, or fails its start and finds nothing to do at its
  restart. In both cases it changes nothing.

### 4.4 Looking at the state, and failures

The service has no command to apply or revert one migration. The way to change the state of a migration is
`sql/migrations.json` and a start of the service, so the file and the database cannot disagree. A person can
still do it by hand with `psql`, as an edge case with rules of its own:
`packages/board-db/docs/10-board-sql-migration-procedures.md` section 9.

To see what is applied in a reality, ask its primary database:

```sql
SELECT name, times_applied, migration_time FROM public.board_db_migrations ORDER BY id;
```

**A failed migration** is reported, in the log line `Service startup failed`, as:

```
Board migrations failed for reality <reality>: Migration <name> failed (<up.sql or down.sql>): <the database error>
```

The log line holds this message and one level of cause. Knex's own message, which holds the whole SQL file,
is one level further down and is not logged, and neither is the PostgreSQL error code: the text of the
database error is what there is to read.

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
| `setMigrationStates(database, location, migrationsConfig, transactionSettings)` | Puts every migration in the state the configuration gives it: in one transaction it sets each of the given database settings, does the three steps of 4.3, and returns the names it reverted and applied. |

How to use the package in another service is in its own `README.md`.

The package has its own tests, with two small migrations of its own (`packages/sql-migrations/test`). The
tests of this service cover the Board's SQL: its `up.sql` and `down.sql` files and the built board.

**A second service that uses the package** gives its own location, with its own migrations state table. Two services
that share one migrations state table would each see the other's migrations as missing files.

### 4.6 After the source tables are replaced

**Code:** the two migrations `board_source_indexes` and `board_source_triggers`. The service has no code
for this: it only applies migrations.

The source tables are replaced about once a month: the old tables go, and new ones take their names. The
Board's triggers go with the old tables, and so can the indexes it created. Nothing in the service notices
this and repairs it by itself. **The rule is: after every replacement a release raises `timesApplied` of
two migrations in `sql/migrations.json`, and is deployed:**

```json
{ "name": "1796256000004_board_source_indexes", "state": "up", "timesApplied": 2 },
{ "name": "1796256000012_board_source_triggers", "state": "up", "timesApplied": 2 }
```

Each replacement raises both numbers by one. The same release holds the migrations that change the Board's
SQL, when the replacement changed columns the Board reads.

At the start of that release, for each reality, in the one transaction of the migrations:

1. `board_source_triggers` is reverted: its `down.sql` drops the triggers of the list the database has,
   those that still exist. `board_source_indexes` is reverted: it drops the indexes the Board created.
2. `board_source_indexes` is applied: it creates an index for each lookup that no index serves. A lookup
   that any valid index already serves is left alone, whatever that index is called.
3. `board_source_triggers` is applied. Its `up.sql` does three things, in this order:
   1. It creates the triggers of the list in the release.
   2. It runs `ANALYZE` on the 15 trigger tables and `gin_clean_pending_list` on the GIN indexes of the
      tables the Board looks things up in. A table that was just created and filled has no statistics, and
      a GIN index that existed while it was filled keeps its entries in a pending list that every lookup
      reads through. Autovacuum corrects both, but the rebuild's lock keeps it out until the rebuild ends.
   3. It computes every flat row again (`board.rebuild_blocking_source_writes`): it locks the 11 source
      tables against writes, writes only the rows that differ, removes the rows of eagles that no longer
      exist, and fails if the number of flat rows is not the number of eagles. It writes a change-log row
      for each row it corrects or removes, which is what refreshes the open boards, and the `entities:*`
      row that makes every client check its watched eagles.

The same file is what builds the Board on a new database: there the flat table is empty, so every row is
written and no change is logged. There is no separate migration for the first build.

**The two migrations create what the lists hold at that time.** The lists, `board.required_source_indexes()`
and `board.expected_source_triggers()`, are in the migration `board_source_index_and_trigger_lists`, which is
not applied again. A trigger or an index that a later migration added to a list is therefore created on the
new tables too. Adding or removing one is a new migration, not a raised `timesApplied`
(`packages/board-db/docs/10-board-sql-migration-procedures.md` 5.3 to 5.5).

**What it holds, and for how long.** The rebuild is part of the migration, so it is in the one transaction of the start. Source writes wait
from the first index or trigger that is dropped or created until the commit, under the lock timeout of the
migrations (`HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS`). The rebuild takes about as long as a first install
of the same data. The `ANALYZE` step is what keeps it there. Without it the same rebuild runs many times longer.
Where a table still has the Board's triggers or indexes, dropping them also makes reads of that table wait until
the commit.

**When it fails,** nothing changes: the migrations of that start are rolled back with it. After a
replacement the triggers are still missing and the numbers in the database are the old ones, the start
fails with `Board migrations failed for reality <reality>: Migration 1796256000012_board_source_triggers failed (up.sql)`, and the pod's restart tries
again. A release that does not match the tables fails this way: when a source column the Board reads was
renamed or removed, the rebuild fails. The release that knows the new structure must be the one that starts
after the replacement.

**When it does not run.** A start whose `timesApplied` numbers are the ones the database has applies nothing
and computes nothing.

**When the release is forgotten.** The Board follows no change of the replaced tables, and nothing repairs
it. The source tables report says so every minute (section 6): it counts the triggers of the list that are
not on their table or do not fire always.

**Two pods that start together** do not both rebuild: the second changes nothing (4.3). When it waits for
the first for longer than the lock timeout, it fails its start, and its restart finds nothing to do.

**The change log after a change of structure.** When every flat row differs, the change log gets one row
for each eagle in one commit, and every API pod reads them all.

**The database user needs rights on the new tables.** The two migrations create triggers and indexes on the
tables that come in, and the replacement does not copy grants.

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
  explained in `08-change-impact-reference.md`.
- **After every drain the state of the queue is read** and written to the metrics (section 6).
- **A failed run is logged** with the job's name and the reality, counted, and tried again at the next
  interval.
- **Each job and each reality runs by itself.** A slow or failing cleanup does not hold the drain, and one
  reality does not hold another.
- **A run waits at most 10 seconds for a connection** (`ACQUIRE_TIMEOUT_MS`). The two jobs and the report of
  a reality share two connections (section 7). A run that gets none in that time fails: it is logged as
  `Board job failed`, counted, and tried again at its next interval.

## 6. Health and metrics

**Code:** `src/api/http/`, `src/common/metrics/`.

`GET /liveness` and `GET /readiness` both answer `{"status":"ok"}`. The service listens only after every
reality was migrated, so readiness means "migrated and listening". A slow or failing queue does not change
it: that is for an alert on the metrics.

`GET /metrics` serves the metrics of the Node process and six of the service, each with the label `reality`:

| Metric | Meaning |
|---|---|
| `board_db_sync_queue_rows` | Rows in the queue after the last run of the drain. |
| `board_db_sync_queue_failed_rows` | Rows whose sync failed at least once. |
| `board_db_sync_queue_oldest_waiting_seconds` | Age of the oldest row that has not failed; 0 when none waits. |
| `board_db_job_failures_total` | Failed runs of a job or of the source tables report. The label `job` says which: `sync queue drain`, `change-log cleanup` or `source tables report`. Each starts at 0. |
| `board_db_missing_source_triggers` | Board triggers missing on the source tables, at the last run of the source tables report. |
| `board_db_missing_source_indexes` | Lookups of the Board in the source tables that no index serves, at the last run of the report. |

**The source tables report** (`src/database/source-tables/`, `SourceTablesReport`) runs once at start and
then every minute for each reality. It counts with `board.missing_source_triggers()` and
`board.missing_source_indexes()`, sets the two metrics, and logs the error
`Board triggers or indexes are missing on the source tables` with the two counts and the tables that miss a trigger, while either count
is above 0. **It repairs nothing, and readiness does not change:** the repair is the start of a release that
raises `timesApplied` (4.6), not a restart, and a pod that is not ready would block the rollout that brings
it.

The three queue metrics are written after each run of the drain that passed. While the drain fails they do
not move; the failure counter covers that case. While a run waits for the lock of an eagle that another
transaction holds, they do not move either and nothing is counted (section 10).

The log lines of the service:

| Message | When |
|---|---|
| `Board migrations are in their configured states` | Once for each reality at start, with the migrations it reverted and applied. A rebuild has no line of its own: it is part of applying `board_source_triggers`. |
| `Board jobs are started`, `Board jobs are stopped` | At start and at shutdown. |
| `Board job failed` | Each failed run of a job or of the source tables report, with the `job`, the reality and the error. |
| `Board triggers or indexes are missing on the source tables` | Every minute while a trigger or an index is missing. |
| `Service is listening` | After every reality was migrated. |
| `Service startup failed` | When the start failed, with the error (4.4). |

## 7. One pod, every reality, no leader

There are three realities (`REALITIES`: `opr`, `drl`, `sim`), each with its own primary database. One pod
handles all of them.

- **One pool for each reality** (`createDatabasePool`), with at most two connections (`MAX_CONNECTIONS`).
  The two jobs and the report share them, so a run can wait for a connection, for 10 seconds at most
  (section 5). The pool sets no statement timeout, which is why a drain can wait without end (section 10).
  It ends a transaction that sits idle for 60 seconds.
- **A reality with no address is not served.** `HERD_BOARD_DB_PRIMARY_URL_OPR`, `_DRL` and `_SIM` are each
  optional. At least one must be set.

**No leader election.** The service runs as one pod, so there is one drain for each reality and nothing has to
choose a leader. During a rollout the old and the new pod overlap, and that is safe for the jobs: the two SQL
functions take their rows with `FOR UPDATE SKIP LOCKED`. For the migrations see 4.3.

## 8. Configuration

**Code:** `src/config/`.

| Variable | Meaning | Default |
|---|---|---|
| `HERD_BOARD_DB_PRIMARY_URL_OPR`, `_DRL`, `_SIM` | The primary database of each reality. | none; at least one is required |
| `HERD_BOARD_DB_PORT` | The port of the three HTTP paths. | 3001 |
| `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` | Milliseconds a change-log row is kept before the cleanup deletes it. At least 3600000, one hour. | 10800000, three hours |
| `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` | Milliseconds a migration waits for a lock on a table that is in use, before it fails. The service sets it as `lock_timeout` on the migration transaction. | 30000, 30 seconds |
| `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` | Eagles the build computes in one statement. The service sets it as `board.eagles_per_build_chunk` on the migration transaction, where `board_source_triggers` reads it for its rebuild (4.6). | 500 |

An invalid value fails the start with the name of the variable.

## 9. How the code is divided

| Folder or file | What it holds |
|---|---|
| `src/main.ts` | Creates the application, listens, and ends the process when the start fails. |
| `src/app` | The two modules. `DatabaseModule` creates the configuration, the pools, the migrations and the jobs, and closes the pools at shutdown. |
| `src/config` | The variables, their checks, and the configuration made from them. |
| `src/database` | The pool factory and its settings. |
| `src/database/migrations` | `BoardMigrations`, which migrates each reality at start and names the reality in a failure; and `BOARD_MIGRATIONS_LOCATION`: the SQL folders, `sql/migrations.json` and the migrations state table. |
| `packages/sql-migrations` | Not in this package. The reading of the configuration file, the migration source for Knex, and the reverts and applies in one transaction (4.5). |
| `src/database/jobs` | `BoardJobs`: the two jobs, their runs for each reality, their errors and their metrics. |
| `src/database/source-tables` | `SourceTablesReport`: the count of missing triggers and indexes, every minute. |
| `src/api/http` | The health paths and the metrics path. |
| `src/common` | The metrics and `getErrorInfo`. |
| `sql` | The migrations and `migrations.json`. The service reads them when it starts, from `sql/` beside `dist/`: the folder is not compiled into `dist`, and must be shipped with the built service. |

## 10. What the design costs

- **One pod is a single point.** While it is down or restarting, nothing drains the queue or trims the change
  log. Queued eagles stay stale on the boards until it is back. Changes that sync inside the writer's
  transaction are not affected.
- **A failure at start in one reality stops all of them.**
- **A replacement of the source tables is repaired only by a release.** Until a release that raises the two
  `timesApplied` numbers is deployed, no change reaches the flat table. The running service reports it
  (section 6) and stays ready.
- **Applying `board_source_triggers` again holds source writes** for a full pass over the eagles, like a
  first install.
- **The drain calls the database every second for each reality,** also when the queue is empty.
- **The drain waits for an eagle that another transaction is syncing,** for as long as that transaction is
  open. There is no timeout on purpose: a long write by the replicator must not fail the drain. A transaction
  that never ends therefore stops the drain of its reality with no error, no count and no change in the
  metrics.
- **A job statement is not cancelled at shutdown.** The pod's termination time must allow for one full run.
- **A first install holds source writes** for the whole build (4.3).

## 11. Changing this code

- **A new job:** add a `BoardJob` to the list that `createBoardJobs` returns (`create-board-jobs.ts`).
  - Its `statement` names `:maxRows`, with the value in the job's `parameters`, and returns a column named
    `"handledRows"`. Every parameter is a number.
  - Its `name` becomes the value of the label `job` in `board_db_job_failures_total`, and is in the log.
  - It also needs `intervalMs`, and `isSyncQueueStateRecorded`, which is true only for the drain.
  - Two integration tests assert the exact list of job counters and change with it:
    `test/database/jobs/board-jobs.integration.spec.ts` and `test/app/app.module.integration.spec.ts`.
  - There are two jobs and a report for each reality against two connections (`MAX_CONNECTIONS`), so a run
    can already wait for a connection.
- **A new reality:** add it to `REALITIES`, add its variable to `boardDbEnvironmentSchema`, and add it to
  `urlByReality` in `loadBoardDbConfig`.
- **A new migration, or any change to the SQL:** `packages/board-db/docs/10-board-sql-migration-procedures.md`.
- **A new setting of a job:** follow `changeLogRetentionMs`, from the variable to the `parameters` of the
  change-log cleanup in `createBoardJobs`, and to the named parameter in its statement. Each job is given
  only its own parameters. The setting is also a field of `BoardDbConfig`, and of the configuration the
  tests use (`test/fixtures/board-db-config.ts`): without it there the type check fails.
