# The database service: how `eagles-db` is designed

This document explains the design of `packages/eagles-db`: the service that installs the board schema, checks
it, and runs its recurring jobs. Read `01-overview.md` first.

The SQL it installs (the flat row, the sync function, the triggers) is described in `02-board-database.md`.
The rules for migration files are in
[decision 001](decisions/001-migrations-are-plain-sql-files-applied-forward-only.md), and the initial build is
in [decision 002](decisions/002-initial-build-is-a-migration-that-locks-source-writes.md). They are not
repeated here.

> **Names.** Every name in `backticks`, and every name in a diagram, is a name in the code and is translated
> when the document moves to the actual repository.
> A line marked **To fill in the actual repo** describes something that exists only there.

## 1. The problem

The Board needs three things done to each database, and none of the existing parts can do them:

- **Someone must install and upgrade the `board` schema.** That takes a connection that may create tables,
  functions and triggers on the primary database.
- **Someone must drain the sync queue and trim the change log.** Both are writes, and both must keep running.
- **Someone must notice when the install is broken,** for example when the triggers are gone.

Who cannot do it:

- **The Board API service** is connected to a read replica. It cannot write.
- **The replicator** is many pods of several kinds. A timer inside it would run many times over.
- **A migration tool that runs at another service's start** applies migrations but runs no jobs and checks
  nothing afterwards.

So there is one small service whose only work is the database: `eagles-db`. It is the only owner of the
`board` schema and of what the Board puts on the source tables (the triggers and one index). The API service
stays read-only.

## 2. The design in one picture

```mermaid
flowchart TD
  MAIN[main.ts] --> CFG[loadEaglesDbConfig]
  MAIN --> HTTP[startHealthAndMetricsServer]
  MAIN -->|1. one reality after another| MIG[migrateRealities]
  MIG --> MD[migrateDatabase]
  MD -->|advisory lock, bootstrap, Knex| DB[(primary database of a reality)]
  MAIN -->|2. all realities at once| MNT[maintainRealities]
  MNT --> V0[verifyDatabase at start]
  V0 -->|a failed check ends the process| MAIN
  MNT --> VL[verifyUntilAborted, every minute]
  MNT --> JOBS[runMaintenanceJobs]
  JOBS --> DRAIN[queue drain, every second]
  JOBS --> CLEAN[change-log cleanup, every hour]
  VL --> H[RealitiesHealth]
  VL --> MET[metrics]
  JOBS --> MET
  H --> HTTP
  MET --> HTTP
```

The service does three things for each reality, in this order: **migrate**, **verify**, **maintain**. It has
no API of its own beyond `/health` and `/metrics`.

## 3. The process and its start-up order

**Code:** `src/main.ts`, `src/maintain-realities.ts`.

### 3.1 Two commands

`main.ts` takes one argument:

| Command | What it does |
|---|---|
| `migrate` | Migrates every configured reality, then exits. |
| `run` | Migrates, verifies, and then maintains until it is told to stop. This is what the pod runs. |

Any other argument is an error. `migrate` exists so that the same runner can be used without starting the
jobs.

### 3.2 The order of `run`

1. **Load the configuration.** An invalid one ends the process before anything is touched.
2. **Start the HTTP server.** `/health` answers 503 from this moment, because every reality starts with one
   failed check, `NOT_VERIFIED_CHECK` (shown as `the database was verified`, not passed). The pod is alive and visibly not ready while the migrations run.
3. **Migrate every reality, one after another** (`migrateRealities`).
4. **Register the shutdown signals** (`SIGTERM`, `SIGINT`). They are registered only now: a signal during the
   migrations ends the process at once, and the open migration transaction rolls back.
5. **Maintain every reality, all at once** (`maintainRealities`). For each reality: verify once, and if every
   check passed, start the repeated verify and the two jobs.

### 3.3 Failing at start ends the process

A failed migration, or a failed check in the first verify of any reality, throws. `main.ts` then aborts the
shared shutdown signal, which also ends the work of the realities that did not fail, closes the HTTP server,
and sets a non-zero exit code.

**Why.** The deployment is meant to be fail-closed: a new pod that cannot bring the database to a good state
never becomes ready, and the restart is the retry. A process that stayed up half-working would hide the
failure.

### 3.4 After the start, nothing ends the process

Once a reality passed its first verify, a later failed check does not throw. It is logged, shown in `/health`
and in the metrics, and the pod turns not ready. A failed job run is logged and tried again at the next
interval.

### 3.5 Shutdown

The signal handler aborts one `AbortController`. Every loop in the service takes its `AbortSignal`:

- A loop that is waiting for its next interval stops waiting at once (`delayUntilAborted`).
- A job run that is in the middle of a statement **finishes that statement**. Nothing cancels it. The loop
  then sees the signal and does not start another.

When every loop has returned, each reality's database pool is destroyed and the HTTP server closes.

## 4. Migrating

**Code:** `src/migrate/`.

### 4.1 What `migrateDatabase` does

`migrateDatabase(database)` is the whole runner. It is also the package's one export (`src/index.ts`): the
API service's test fixture calls it, and the local install script (`scripts/database.mjs`) runs the built
`main.js`. So a test database, a local one and a deployed one are all installed by the same code.

In order:

1. **Read the SQL files** (`readSqlFiles`): `sql/bootstrap.sql`, and every `.sql` file of `sql/migrations`
   sorted by name. No migration file at all is an error.
2. **Take a session advisory lock** on a connection of its own (`migrateUnderLock`).
3. **Run the bootstrap.** It creates the `board` schema. Knex keeps its history table in that schema and does
   not create the schema itself.
4. **Free the Knex lock** (`forceFreeMigrationsLock`).
5. **Apply the pending migrations** (`database.migrate.latest`). Knex records them in
   `board.schema_migration`.
6. **Release the advisory lock.**

It returns the names of the migrations it applied and the schema version, which is the name of the last
migration file this build ships.

### 4.2 Plain SQL files handed to Knex

Knex expects migrations as JavaScript modules. `createSqlMigrationSource` is a small adapter: it gives Knex
the list of files, and for each file an `up` that runs the file's text. Its `down` throws, because there are
no undo files.

`runSqlText` escapes every `?` in the text before handing it to Knex. Knex reads a question mark as a
placeholder for a value, and the SQL uses `?` as an operator.

### 4.3 Two locks, and why the second one is freed by force

- **Knex's own lock** is a row in `board.schema_migration_lock`. When a run is killed in the middle, the row
  stays set, and Knex then refuses every later run.
- **The advisory lock** belongs to a database session. When the process dies, the database releases it by
  itself.

The runner takes the advisory lock first. While it holds it, no other run can be active, so the Knex row can
only be a leftover and is always safe to free. Two runs on one database go one after the other: the second
waits for the advisory lock, then finds nothing to apply.

The advisory lock needs a direct connection to the primary database. It does not survive a connection pooler
in transaction mode.

### 4.4 One transaction for a whole run

Knex applies all the pending migrations of one run in a single transaction, so a run applies all of them or
none. [Decision 002](decisions/002-initial-build-is-a-migration-that-locks-source-writes.md) depends on this.

### 4.5 Realities are migrated one after another

`migrateRealities` loops over the realities and waits for each. Each gets its own pool, destroyed when its
migration ends. **Reason to confirm with the owner.** The writer's reading: a failure then stops before the
next reality is touched, and the log reads in order.

## 5. Verifying

**Code:** `src/verify/`.

### 5.1 Checks that report and never repair

`verifyDatabase` reads the database catalog with one statement (`BOARD_CATALOG_SQL`) and turns the answer into
a list of checks. Each check has a name, a passed flag and an optional detail text.

| Check | Passes when |
|---|---|
| `the verify ran` | The statement could be run at all. |
| `board objects installed` | The three tables exist, and three functions: the two the service calls (`board.sync_queued_eagles`, `board.delete_expired_change_log_rows`) and `board.sync_eagle_rows`. |
| `board triggers installed and always enabled` | Exactly `EXPECTED_TRIGGER_COUNT` (57) triggers call a function of the `board` schema, and every one of them is `ENABLE ALWAYS`. |
| `no invalid index on the board or source tables` | No index in the schemas `board`, `herd` or `zoo` is invalid or not ready. |

The service repairs nothing it finds. A missing trigger is reported; it is not put back.
**Reason to confirm with the owner.** The writer's reading: every repair is a schema change, schema changes
are migrations, and a service that quietly re-created objects would hide that something removed them.

### 5.2 A verify that cannot run is a failed check, not an error

`verifyDatabase` never throws. When the database cannot be reached, it returns one failed check,
`the verify ran`, with the error message as its detail. Health and metrics then show the failure through the
same path as any other, and the repeated verify keeps running and recovers by itself when the database is
back.

### 5.3 The trigger count is a constant of the service

The number 57 is not read from the migrations. It is written in `verify.constants.ts`. A migration that adds
or removes a trigger must change it in the same change, and the verify test on a fresh install fails until it
does. The count is exact: an extra trigger fails the check too.

### 5.4 The queue state is a measurement, not a check

When the board objects exist, the verify also reads the sync queue (`SYNC_QUEUE_STATE_SQL`): how many rows,
how many of them failed before, and the age of the oldest. This goes to the metrics only. A queue with rows in
it is normal and never makes the pod not ready.

### 5.5 When it runs

Once at start, where a failed check ends the process (3.3), and then every minute (`VERIFY_INTERVAL_MS`) in
`verifyUntilAborted`, where a failed check is logged and reported. **Reason to confirm with the owner** for
the one-minute interval. The writer's reading: it bounds how long a removed trigger goes unnoticed, and the
statement is cheap.

## 6. Maintaining

**Code:** `src/maintenance/`.

### 6.1 A job is data

A maintenance job is a value of type `MaintenanceJob`: a name, one SQL statement that takes a row limit and
returns how many rows it handled, the row limit, and an interval.

| Job | Statement | Row limit | Interval |
|---|---|---|---|
| `queue drain` | `board.sync_queued_eagles` | 500 | 1 second |
| `change-log cleanup` | `board.delete_expired_change_log_rows` | 10,000 | 1 hour |

All the logic is in the database functions. The service only calls them on time.

**Why one second for the drain.** Most changes never enter the queue; the trigger syncs them inside the
writer's transaction. For the ones that do, the drain interval is added to the time until a board shows the
change, and the API service polls every 250 ms. A call on an empty queue costs two reads of an empty
table. A row that keeps failing does not get retried every second: the database function waits longer after
each failed attempt.

**Why one hour for the cleanup.** **Reason to confirm with the owner.** The writer's reading: the function
deletes rows older than the retention, three hours unless set otherwise, so running it more often removes nothing more.

**Not chosen:** waking the drain with `LISTEN`/`NOTIFY` from the queue insert. It removes the wait, but adds a
notification to the writers' transactions and needs a connection that only listens.

### 6.2 The loop

`repeatMaintenanceJobUntilAborted` is the one loop both jobs use:

1. Run the job once.
2. **If it handled as many rows as its limit, run it again at once.** A full run means rows were left behind.
   This repeats until a run comes back short, or the service is shutting down.
3. Wait for the interval.
4. Start again.

A run that throws is logged, and the loop goes on to the wait. A failing job therefore retries at its own
interval and never ends the process.

The loop does not know what a job does. It receives a function, `runJobOnce`, that returns a number.
`runMaintenanceJobs` builds that function for each job: the statement, wrapped in the metrics measurement.
This is what lets the loop be tested with no database.

### 6.3 Each job and each reality runs by itself

`runMaintenanceJobs` starts one loop for each job, and `maintainRealities` starts one set for each reality.
They do not wait for each other. A slow cleanup does not delay the drain, and a reality whose database is down
does not stop the others.

## 7. One pod, every reality, no leader

There are three realities (`REALITIES`: `opr`, `drl`, `sim`), each with its own primary database. One pod
handles all of them.

- **One pool for each reality** (`createPrimaryDatabase`), with at most three connections
  (`MAX_CONNECTIONS`). The work of one reality after start-up is three loops: the verify and the two jobs.
- **A reality with no address is skipped.** `HERD_EAGLES_DB_PRIMARY_URL_OPR`, `_DRL` and `_SIM` are each
  optional. At least one must be set.

**No leader election.** The service runs as one pod, so there is one drain for each reality and nothing has to
choose a leader. **Reason to confirm with the owner** for choosing one pod over several with a leader. The
writer's reading: the work is small, a restart of a few seconds only delays the queue, and a leader lock is
code that can fail in its own ways.

Two things keep a second instance harmless, which matters during a rollout when the old and the new pod
overlap:

- The migration run is under the advisory lock (4.3).
- The drain and the cleanup are safe with two callers: the database functions take their rows with
  `FOR UPDATE SKIP LOCKED`.

## 8. Health and metrics

**Code:** `src/health/`, `src/http/`, `src/metrics/`.

### 8.1 Health is the last verify of every reality

`createRealitiesHealth` holds the latest list of checks for each reality. The verify writes to it
(`setRealityChecks`); the HTTP server reads from it (`getHealthReport`).

`/health` answers 200 when every check of every configured reality passed, and 503 otherwise. The body lists
the checks of each reality, so the answer says what is wrong and where. It is meant as the pod's readiness
and startup check.

Health never asks the database anything when it is called. It answers from memory, so the endpoint is fast and
cannot hang on a slow database.

### 8.2 Metrics

`/metrics` serves a `prom-client` registry of the service's own (`metricsRegistry`), with the default process
metrics and these, each labelled with the reality:

| Metric | Says |
|---|---|
| `eagles_db_job_batch_duration_seconds` | How long each run of a job took. |
| `eagles_db_job_handled_rows_total` | Rows synced by the drain, or deleted by the cleanup. |
| `eagles_db_job_failures_total` | Runs of a job that failed. |
| `eagles_db_check_passed` | Each check of the last verify: 1 or 0. |
| `eagles_db_queue_rows` | Rows in the sync queue at the last verify: all, and those that failed before. |
| `eagles_db_queue_oldest_age_seconds` | Age of the oldest queue row at the last verify. |

The queue metrics live here and not in the API service because this is the service connected to the primary
database, where the queue is.

### 8.3 The HTTP server

`startHealthAndMetricsServer` is Node's own `http` server with two paths. It receives the health reader and
the registry as arguments and knows nothing else about the service.

### 8.4 Logging and metrics are plain here

`writeLog` writes one JSON line to the console. A `Log` is a function, passed as an argument to everything
that logs; `withLogFields` returns a `Log` that adds fixed fields, which is how every line of a reality
carries its name.

**To fill in the actual repo:** the logger and the metrics are replaced by the organisation's own services.
Because `Log` is passed in and never imported by the modules that use it, the replacement is made in
`main.ts`.

## 9. Configuration

**Code:** `src/config/`.

`loadEaglesDbConfig` validates the environment with a `zod` schema and returns a typed `EaglesDbConfig`:
the list of realities with their addresses, and the port.

| Variable | Meaning | Default |
|---|---|---|
| `HERD_EAGLES_DB_PRIMARY_URL_OPR`, `_DRL`, `_SIM` | The primary database of a reality. | none; at least one is required |
| `HERD_EAGLES_DB_PORT` | The port of `/health` and `/metrics`. | 3001 |
| `HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS` | Whole hours a change-log row is kept before the cleanup deletes it. At least 1. | 3 |

An invalid value, or no address at all, throws one error that lists every problem. The rest of the code
receives the typed value and never reads the environment.

Intervals and limits are not configuration. They are constants in the code (`maintenance.constants.ts`,
`verify.constants.ts`, `primary-database.constants.ts`).

## 10. How the code is divided

| Folder or file | Responsibility | Depends on |
|---|---|---|
| `src/main.ts` | The command line, the start-up order, the shutdown signal, the exit code. | everything |
| `src/maintain-realities.ts` | For each reality: first verify, then the repeated verify and the jobs; connects verify results to health and metrics. | `database`, `verify`, `maintenance`, `health`, `metrics`, `config`, `common` |
| `src/migrate` | The runner: read files, lock, bootstrap, Knex. | `database`, `config` (types), `common` (types) |
| `src/verify` | The checks, the queue measurement, the repeated verify. | `common` |
| `src/maintenance` | The job definitions, running one job once, the loop. | `metrics`, `config` (types), `common` |
| `src/health` | The latest checks of each reality and the report made from them. | `verify` (types), `config` (types) |
| `src/metrics` | The registry, the metric definitions, and the functions that record a job run and a verify result. | `maintenance` (types), `verify` (types), `config` (types) |
| `src/http` | The HTTP server for `/health` and `/metrics`. | `health` |
| `src/database` | Creates a Knex pool for one primary database. | nothing |
| `src/config` | Environment validation and the reality names. | nothing |
| `src/common` | The log function, error details for a log line, a wait that an abort ends. | nothing |

Four rules shape this division:

- **The parts do not know each other.** `verify` returns a result and takes a function to report it to. It
  does not import `health` or `metrics`. `maintain-realities.ts` is the one place that connects them.
- **Things that wait take an `AbortSignal`.** One signal from `main.ts` reaches every loop, so shutdown is one
  call.
- **Things that log take a `Log`.** No module imports a logger.
- **Loops are apart from what they repeat.** `job-loop.ts` repeats a function; `maintenance.ts` says what the
  function is.

Where the code does not follow these today:

- `maintenance` imports `measureJobRun` from `metrics`, and `metrics` imports the type `RunJobOnce` from
  `maintenance`. The two folders depend on each other.
- `metrics` is the one part that is imported directly and not passed in: the metric objects are module-level
  values on a shared registry.

## 11. What the design costs

- **One pod is a single point.** While it is down or restarting, nothing drains the queue or trims the change
  log. Queued eagles stay stale on the boards until it is back. Changes that sync inside the writer's
  transaction are not affected.
- **A failure at start in one reality stops all of them,** because it ends the process.
- **The service only reports.** After the source tables are replaced and the triggers are gone, the pod turns
  not ready within a minute and stays so until someone adds a migration.
- **The drain calls the database every second for each reality,** also when the queue is empty.
- **A job statement is not cancelled at shutdown.** The pod's termination time must allow for one full run.
- **The trigger count is kept by hand** in two places that must agree: the migrations and the constant.

## 12. Changing this code

- **A new maintenance job:** add a `MaintenanceJob` to `maintenance.constants.ts` and to the list in `runMaintenanceJobs`. A job whose statement takes more than the row limit lists the rest in `parametersAfterRowLimit`, as `getChangeLogCleanupJob` does.
  Its statement must take the row limit as its first parameter and return a column named `handled_rows`. The
  loop, the metrics and the shutdown need no change. A third job makes four loops for each reality against
  three connections (`MAX_CONNECTIONS`), so a loop can then wait for a connection.
- **A new check:** add its name to `VERIFY_CHECK_NAME` and its entry to the list in `fetchVerifyResult`.
  Health and the `eagles_db_check_passed` metric pick it up by themselves. Remember that a failed check at
  start ends the process.
- **A new reality:** add it to `REALITIES`, add its variable to `eaglesDbEnvironmentSchema`, and add it to
  `primaryUrlByReality` in `loadEaglesDbConfig`; the compiler requires the last one.
- **A migration that adds or removes a trigger:** change `EXPECTED_TRIGGER_COUNT` in the same change.
- **A new migration:** see
  [decision 001](decisions/001-migrations-are-plain-sql-files-applied-forward-only.md).
- **Do not make the service repair what the verify finds.** The design depends on every change to the schema
  being a migration.
