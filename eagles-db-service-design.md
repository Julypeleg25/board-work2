# Eagles database service (`eagles-db`) — design draft

**Status:** built in `packages/eagles-db`, 2026-12-28, except the points marked "not built".
**Question numbers** refer to `OPEN_PRODUCTION_QUESTIONS.md`; **decision numbers** to `migrations-opencode/DECISIONS.md`
(deleted from the repository on 2026-12-29; read it with `git show c95500c:migrations-opencode/DECISIONS.md`).

## 1. Summary

A new service, `eagles-db`, becomes the only owner of the `board` schema and of everything the Board puts on the
source tables (triggers, one index). It does three things, in this order, for each reality:

1. **Migrate** — bring the database to the schema version this build ships.
2. **Build and verify** — fill the flat table when it is empty, and check the install.
3. **Maintain** — drain the sync queue every second and delete expired change-log rows every hour.

**Out of scope** (owner decision, 2026-12-28): what happens to the Board when the source tables are replaced
(decisions 4–7). It is handled later, probably by a migration file. See section 5.3.

The Board API service stays read-only on the replica and only checks that the schema version it needs is there.
Hasura no longer carries any Board migration.

**Terms.** *INT* is the name `OPEN_PRODUCTION_QUESTIONS.md` uses for the one non-production environment that
already received Board migrations; it is read here as the integration environment. A *reality* is one of the
three databases the replicator serves. A *role* is a PostgreSQL database role (section 7).

## 2. Facts the design rests on

| Fact | Source |
|---|---|
| Hasura runs each migration in one transaction, so the initial build must lock all eleven source tables against writes and cannot build an index concurrently. | Q8, `hasura/README.md` |
| Hasura applies only `up` at container start. Changing a migration is a manual down and up with the CLI in every environment. | Q4 |
| Two Hasura pods apply the same list with no lock; untested. A pod check shorter than the build kills it in a loop. | Q21 |
| The Board API service connects to a read replica only and cannot write. | Q27, Q28 |
| The drain and cleanup were assigned to the replicator, which turned out to be many pods of several kinds; "a deployment of its own with one or two pods" is listed as an open option. | Q27 |
| There are three realities, each with its own database. | Q27 |
| Only INT ever received Board migrations (the old 17). Production never did. | Q5 |
| About monthly the source tables are dropped and replaced; the Board's triggers and source index go with them. | Decisions 4–7 |
| The kit has no `GRANT`; which user may call the drain is undecided. | Q18 |
| `pg_cron` is not installed. | Q16 |
| The local database was once installed from older SQL and drifted (`queued_at` vs `created_at`). | Q27 |

## 3. Shape of the service

- **Package:** `packages/eagles-db` (`@herd/eagles-db`). Plain Node and TypeScript; `knex`, `pg`, `zod` and
  `prom-client` are already dependencies of the service. No HTTP API beyond `/health` and `/metrics`.
- **Connections:** one small Knex pool per reality, to that reality's **primary**
  (`HERD_EAGLES_DB_PRIMARY_URL_OPR`, `_DRL`, `_SIM`). A reality with no URL is skipped.
- **Deployment:** one Deployment with one pod (owner decision, 2026-12-29). That pod handles all three
  realities (`opr`, `drl`, `sim`), so there is one drain per reality and no leader election.
- **Start-up sequence:** serve `/health` (failing) and `/metrics` → migrate every reality → verify every
  reality → per reality, start the timers. A failure in migrate or in the
  first verify ends the process with a non-zero exit code.

## 4. Migrations

### 4.1 Two kinds of SQL

| Kind | Contents | Rule |
|---|---|---|
| **Migrations** | Everything that is installed: the `board` schema's tables and indexes, every function, procedure, trigger and view, the initial build of the flat table, the source index, grants, one-off data fixes | Knex migrations: numbered files, forward only, each applied once. Never edited after it has run anywhere. |
| **Operational** | The queue drain, the change-log cleanup, the light verify | Not migrations. Jobs of the service (section 5). |

Owner decision, 2026-12-28: everything goes through Knex; there is no step of our own that re-applies changed
function files. So a change to a function, trigger or view is a **new migration file** that holds the whole
`CREATE OR REPLACE` statement again. The body in force is the one in the last migration that touched it; the
installed definition can always be read from the database (`pg_get_functiondef`).

Two limits of `CREATE OR REPLACE` to remember in such a migration: changing a function's arguments creates a
second function, and changing its return type fails. Both need a `DROP FUNCTION` for the old signature in the
same file.

Compared with Hasura (Q4) what is gained is that a change never needs a manual down and up: it is always one
more file on top.

### 4.2 Layout

```
packages/eagles-db/sql/
  bootstrap.sql
  migrations/    0001-board-tables.sql, 0002-board-row-sync.sql,
                 0003-board-source-triggers.sql, 0004-board-maintenance.sql,
                 0005-board-initial-build.sql, 0006-board-row-indexes.sql,
                 0007-board-source-index.sql, …
```

Migrations are applied in name order. The checks, the build and the uninstall script are still in `db/` and
move with the jobs.

The four installed files of `db/board` moved here. `npm run db:install` calls the same runner against the local
container, so local and deployed installs go through one path. Today there are two (the `psql` sequence and the
Hasura kit), which is how the local drift in Q27 happened.

### 4.3 Runner

- **Knex migrations.** The files stay plain SQL; a small migration source hands them to Knex. Knex keeps its
  history in `board.schema_migration` and its lock in `board.schema_migration_lock`, applies all the
  pending migrations of one run in a single transaction, and refuses to start when the database holds a migration the build does
  not have. No `down` files: an undo is a new migration, and a full removal stays a separate operator script
  (`99-board-uninstall.sql`).
- **One run, one transaction.** A first install is therefore all or nothing: tables, functions, triggers, the
  build and the indexes commit together, or none of them exists. There is no moment in which the triggers are
  live and the flat table is not built.
- **What Knex does not check:** an applied file that was edited later, and a new file that sorts before an
  applied one (Knex runs it). Both are kept out by review: a migration is never changed once merged.
- **Locks:** the whole run is under one session advisory lock per database, so two pods never migrate at once;
  the second waits and then finds nothing to do. Under that lock the runner first frees the Knex lock: Knex
  leaves it set when a pod is killed in the middle of a migration, and no other runner can hold it then.
- **Lock timeout:** the migrations that touch source tables set `lock_timeout = 5s`. One that cannot get its
  lock fails, the process ends, and the pod's restart is the retry.
- **Bootstrap:** `sql/bootstrap.sql` creates the `board` schema, which Knex needs and does not create.
- **Version marker:** the last name in `board.schema_migration`. There is no separate ready flag: the build
  is migration `0005`, so a database that records it is built.

## 5. Operational jobs

| Job | When | What |
|---|---|---|
| **Queue drain** | Every second (a constant) | `board.sync_queued_eagles(500)`, repeated at once while a batch comes back full. See 5.2. |
| **Change-log cleanup** | Every hour | `board.delete_expired_change_log_rows(10000)`, repeated while full. |
| **Light verify** | At start and every minute, on every pod | Three checks: the board objects exist; all 57 triggers exist and are `ENABLE ALWAYS`; no invalid index on the board or source tables. Also reads the queue state (rows, failing rows, age of the oldest), which is a metric and not a check: a queue with rows in it is normal. |
| **Stale-row count** (not built) | Nightly, and on demand | `CALL board.count_stale_rows()` (costs about a rebuild). Reports whether the race of decisions 8–9 occurs in practice. |

Shutdown: on `SIGTERM` the timers stop, the running batch finishes. An initial build
that is interrupted rolls back as a whole and starts again.

The service repairs nothing by itself. What the verify finds (a missing trigger or table, an unknown object,
a failing gate) is reported and makes the pod not ready.

### 5.1 The initial build is a migration that locks the source tables

Owner decisions, 2026-12-28: the initial build holds a write lock on the source tables for its whole duration,
and it is a Knex migration, not a job of the service.

- **`0005-board-initial-build.sql`** locks every source table that has a Board trigger (fifteen in this
  repository) in `SHARE` mode, and `board.eagle_row` against other writers, then syncs every eagle in chunks of
  500, removes flat rows whose eagle is gone, empties the queue, and fails if the flat rows and the eagles do
  not match in number. Reads continue. Nothing can change under the build, so the flat table it commits is
  exactly the source at one moment.
- **`0006-board-row-indexes.sql`** creates the ten indexes of the flat table over the filled table and runs
  `ANALYZE`.
- **`0007-board-source-index.sql`** creates the one index the board needs on a source table, a GIN index on
  `herd.eagle("elephantIds")`, with a plain `CREATE INDEX`: `CONCURRENTLY` cannot run in a transaction, and on
  a first install source writes already wait for the build. An equivalent index the source already has is used
  as it is. Created on a database that is already live, it makes writes to `herd.eagle` wait while it builds.
- **Lock timeout:** the locks are taken with a 5 second timeout. On a busy table the run fails at once instead
  of queueing behind writers; the process ends and the pod's restart is the retry.
- **How long writes wait:** on a first install, from the creation of the triggers (migration `0003`) to the
  commit after the indexes, because Knex runs the pending migrations in one transaction. The last measurement
  on INT was 88 seconds for build and indexes at 213,609 eagles. Writers with a statement or lock timeout
  shorter than that fail during it. The time on production volumes is still to be measured (Q8).
- **No lock for each eagle during the build.** `board.sync_eagle_rows` normally takes one advisory lock for
  each eagle and keeps it to the end of the transaction. In one transaction over every eagle that is more
  locks than the server's lock table holds (64 for each of the 1,000 allowed connections, about 64,000, against
  213,609 eagles on INT), and the build would fail with "out of shared memory". The migration sets
  `board.initial_build` for its transaction and the sync skips those locks; the table locks already keep every
  other sync out.
- **Change log:** the build removes the one change it logged for each eagle and leaves a single row that tells
  a service that is already polling to fetch everything again, as `board.rebuild()` does.
- **Building again later** (for example after the source tables were replaced) is a new migration file.

`npm run board:build` (`db/board/20-board-initial-build.sql`) stays as a local tool: it recomputes the flat
rows after the fixture is loaded, in committed batches and without the table locks.

### 5.2 Drain interval

Most changes never enter the queue: the trigger syncs the flat row inside the writing transaction. The queue
holds only what could not be done there — a statement that touched more eagles than the inline limit
(`large_statement`), a sync that failed (`sync_failed`), a change-log insert that failed (`change_log_failed`).
For those, the drain interval is added to the time until a board shows the change, and 5 seconds is long next
to the API service's 250 ms change-log poll.

- **1 second**, a constant in the code. A call on an empty queue is two index lookups on an empty table.
- **Backoff for failing rows:** before, every call retried every failing row and logged a warning for each;
  at one call per second a row that can never be synced would be retried and logged every second. Now a
  failing row is retried only when its last attempt is older than 10 seconds for each failed attempt, 5 minutes
  at most (`board.queue_retry_delay`; `SET board.queue_retry_delay` changes the base).
- Not chosen for now: waking the drain with `LISTEN`/`NOTIFY` from the queue insert. It removes the wait
  entirely but adds a notification to source transactions and needs a connection that only listens. Worth it
  only if one second proves too long.

### 5.3 Source table replacement: not part of this work

About monthly the source tables are dropped and replaced (decisions 4–7), and the Board's triggers and its
source index go with them. Putting them back and recomputing the flat rows is **not** designed here. Until it
is, the light verify reports the missing triggers within a minute of a replacement and the pod turns not
ready, so the breakage is visible, but nothing repairs it.

Two facts for whoever takes it up: the list of trigger installations is inline in migration `0003`, which Knex
does not run twice, so a repair needs either a new migration after each replacement or one SQL function that
installs all triggers; and `board.restore_after_source_replacement()`, named in decision 5, does not exist in
the SQL.

## 6. Concurrency

- **One instance:** the service runs as one pod, so nothing chooses a leader. The leader lock was removed
  on 2026-12-29.
- **Migration lock:** a migration run still holds a session advisory lock. It needs a direct connection to
  the primary; it does not survive a pooler in transaction mode. To confirm with the DBA.
- **Safety net:** the drain and the cleanup stay safe with two callers (`FOR UPDATE SKIP LOCKED`), so the
  brief overlap of the old and the new pod during a rollout does no harm.

## 7. Roles

These are **PostgreSQL database roles**: the users the two services log in to the database with, created with
`CREATE ROLE` and given rights with `GRANT`. They are not roles in the code and not cloud or Kubernetes
identities. How their passwords reach the pods follows whatever the existing services do. Who creates the
roles (the DBA, or a migration run by a more privileged user) is open point 2 in section 12.

| Role | Used by | Rights |
|---|---|---|
| `board_owner` | `eagles-db` | Owns the `board` schema and all its objects. May create triggers on the source tables and the index on `herd.eagle`. `SELECT` on the source tables. |
| `board_reader` | Board API service (replica) | `USAGE` on `board`, `SELECT` on its tables and views. |

- One role for migrating and for the jobs: it is one process, so splitting them protects nothing. The split
  that matters is that the API service's role cannot write.
- The trigger functions are `SECURITY DEFINER` and run as `board_owner`, so the roles that write the source
  tables need no rights on `board`.
- Grants are a migration; the role names must be the same in every environment and reality. This
  settles Q18.
- **Catch:** creating an index needs ownership of `herd.eagle`, and after each monthly replacement the new
  tables belong to whoever created them — any `TRIGGER` grant on the old tables is gone. So `board_owner`
  must be a **member of the role that owns the source tables**, or the replacement job must re-grant after
  each swap. Membership is simpler and is the recommendation.

## 8. Contract with the Board API service

- At start, and on reconnect, the API service reads the last name in `board.schema_migration` and refuses to
  serve when it is lower than the version it was built for (a version from `0005` on means the flat table is
  built).
- `eagles-db` deploys first. Changes follow expand-then-contract: a release may add what the next API version
  needs, and removes what the previous one needed only one release later. This replaces "the database and the
  service must be deployed together" (decision 11) with an order.
- The API service has no queue gauges; `eagles-db` serves the queue state on `/metrics` (port
  `HERD_EAGLES_DB_PORT`, default 3001), each labelled with the reality:
  `eagles_db_job_batch_duration_seconds`, `eagles_db_job_handled_rows_total` and `eagles_db_job_failures_total`
  for the drain and the cleanup, `eagles_db_check_passed` for each check of the last verify,
  `eagles_db_queue_rows` (queued, failing) and `eagles_db_queue_oldest_age_seconds`. Not built: a migrate-result
  metric (a failed migrate ends the process) and the stale-row count.
- `/health` answers 200 when the last verify of every configured reality passed every check, otherwise 503;
  the body lists the checks of each reality. It is meant as the readiness and the startup check. A verify that
  cannot reach the database counts as a failed check, so the pod turns not ready and stays alive.

## 9. Fail-closed deployment

Hasura gave one useful property: a failed migration stopped the new pod and left the old one serving. The same
holds here: rolling update with no unavailable pods, readiness only after migrate and light verify passed on
every configured reality. The initial build is one of the migrations, so on a first install the pod's
startup check must allow the build time; a check that gives up earlier kills the pod, the build rolls back as
a whole and starts again at the next start (the same point as Q21 for Hasura).

## 10. Transition off Hasura

**Production:** nothing to undo. The clean kit was never pushed. The Board folders simply never enter the
Hasura migrations directory.

**INT** (each reality that has the Board installed):

1. Stop whatever drains today on INT, if anything does.
2. Remove the Board folders from the Hasura migrations directory and let Hasura redeploy. This comes first on
   purpose: a Hasura pod that restarts with the old folders after the undo would apply all 17 again (Q21).
3. Remove the old Board with the kit's one-transaction removal script (instructions step 10, way C). The 17
   `down.sql` files cannot be used once their folders are gone, and a clean removal avoids the shape differences
   listed in Q5 (queue columns, change kinds 0 and 3, `board.change_log_cleanup`).
4. Clear the 17 versions from Hasura's migration record so a later status check is clean.
5. Confirm the Hasura metadata names nothing in `board` (Q23 says it does not).
6. Deploy `eagles-db`. It installs from nothing, builds, runs the gate. The last measured build on INT
   was 88 seconds at 213,609 eagles; source writes are blocked for that time (5.1).

Not chosen: adopting the installed INT schema in place with a baseline migration. It would need a one-off
migration for every difference in Q5, for an environment whose flat table can be rebuilt in minutes.

**This repository** (done 2026-12-28): `hasura/`, `scripts/hasura-migrations.mjs`, the `hasura:migrations`
script and the Hasura case in `scripts/test/database.spec.mjs` are removed. This closes Q38. The board kit
(`migrations-opencode/board-kit`, its test and its documents) was removed on 2026-12-29 and restored later the
same day, both by owner decision: it is the record of what was implemented in the actual repository. So the
Board SQL exists twice, in `packages/eagles-db/sql` and in the kit templates, and the two have not been
compared (question 27 in `OPEN_PRODUCTION_QUESTIONS.md`).

## 11. What this changes in earlier decisions

| Earlier | Becomes |
|---|---|
| Q4: Hasura applies migrations; a change is a manual down and up. | `eagles-db` applies them with Knex; a change is a new migration file. |
| Q8: the build locks source writes for its whole duration. | Unchanged: the build still locks them (5.1). It no longer runs inside a pod's start. |
| Q21: two Hasura pods, pod-check time, metadata order. | No longer applies to the Board. |
| Q27, option 3: the replicator runs the timers. `BOARD_TIMER_TO_REPLICATOR` task. | `eagles-db` runs them. The replicator is not changed. |
| Decision 2: flat-table indexes and the ready marker in the last migration. | Same: indexes in the migration after the build. The recorded migration is the marker. |

## 12. Open, for the owner or the DBA

1. May a new deployment connect to the primary of each reality, directly (no transaction-mode pooler)?
2. Can `board_owner` be a member of the role that owns the source tables? Who creates the roles?
3. Does INT have all three realities, and is the Board installed in each (Q27)?
4. Which SQL is the source from now on: `packages/eagles-db/sql` or the kit templates?
5. Is the Hasura record cleaned with the CLI or by hand, and who does it on INT?
6. Still open and unchanged by this design: Q25 (does the replicator ever `TRUNCATE` a source table) and Q26
   (its isolation level).

## 13. Build order

1. **Runner — built 2026-12-28, branch `eagles-db-runner`.** Package, Knex migrations from plain SQL files,
   advisory lock. Local `db:install` goes through it. Tests against a local PostgreSQL 14 container: fresh
   install, second run is a no-op, an added migration, a failed migration rolls back, a database newer than
   the build, two runners at once, a Knex lock left set by a stopped runner. Readiness gate G2 (a text match on
   the sync function that had gone stale) is removed; the last gate proves the same thing by behaviour. Left for later steps: the source
   index (`db/board/14`) is still run by `psql`, and the fixture of the service tests still applies the SQL
   files itself instead of calling the runner.
2. **Drain and cleanup worker — built 2026-12-28.** `node dist/main.js run` migrates every reality, then
   for each reality drains the queue every
   second and deletes expired change-log rows every hour; `SIGTERM` finishes the running batch. Failing queue rows wait 10 seconds for each failed attempt, 5 minutes at most
   (`board.queue_retry_delay`, in migration `0004`). `npm run board:maintain:local` runs it against the local
   cluster; `scripts/local-board-maintenance.mjs` is removed.
3. **Initial build — built 2026-12-28** as migrations `0005` and `0006` (5.1). Tests: every eagle gets a flat
   row equal to a fresh sync; source writes fail to get their lock while the build's transaction is open and
   reads go through; no lock for each eagle is taken; a busy source table fails the whole install and the next
   run succeeds. Not tested: the build on real volumes.
   The source index is migration `0007`.
   The service's test fixture and `scripts/database.mjs` install the board only through the runner
   (`migrateDatabase`, exported by the package); `db/install-sequence.json` lists the source files alone.
4. **Verify, health and metrics — built 2026-12-28** (sections 5 and 8). The number of triggers the verify
   expects (57) is a constant of the service: a migration that adds or removes triggers changes it too, and
   the verify test on a fresh install fails until it does.
   **Still to build in the service:** the nightly stale-row count.
5. **API service handshake:** read the schema version, refuse when it is too low.
6. **Roles and grants migration,** tested with a non-superuser (not covered by any test so far, Q24).
7. **INT transition** by the steps in section 10, one reality first.
