# 002. The initial build is a migration that locks source writes

**Status:** in force. Decided 2026-12-28.
**Applies to:** the migrations `board_initial_build`, `board_finish_build` and `board_source_indexes` in
`packages/board-db/sql/migrations`.

## The decision

Filling `board.eagle_row` for the first time is the migration `board_initial_build`, not a job of the service.
While it runs it holds a `SHARE` lock on every source table the flat row is computed from. Reads continue.
Writes to those tables wait until the transaction of the start commits.

## Why

**The flat table must equal the source at one moment.** If source rows could change while the build reads
them, the build could commit a flat row computed from data that was already replaced. Locking writers out
makes the result exact, with no second pass to catch up.

**A first install is all or nothing.** The service applies all the missing migrations of a start in one
transaction (`docs/03-board-db.md` 4.3). So the tables, the functions,
the triggers, the build and the indexes commit together, or none of them exists. There is never a database in
which the triggers are live and the flat table is half built.

**No separate "ready" flag is needed.** A database that records the migration `board_initial_build` is built. The API service is
meant to read the migration record at start and refuse to serve when it is too low; that check is not built
yet.

## The price

Source writes wait for most of the first install: from the first migration that locks a source table to the
commit after the indexes. That migration is `board_source_indexes` for a table that lacks one of the indexes
the Board needs, and `board_source_triggers` for the others.

- Two measurements on INT are recorded in `OPEN_PRODUCTION_QUESTIONS.md`: 88 seconds for the build and the
  indexes at 213,609 eagles, and later (2026-12-15) 30 seconds for the whole install at 213,613 eagles. Both
  were taken with earlier sets of migration files, not with these fourteen.
- A writer whose statement or lock timeout is shorter than that fails during the install.
- The time on production volumes has not been measured.

This happens at the first install of each database. It happens again, with the same lock, when a migration asks
for it with a row in `board.rebuild_request` (see below). The migration `board_source_triggers` asks for it
each time it is applied, which is what happens after the source tables were replaced.

## Details that are easy to break

- **The locks are taken with a 30 second timeout** (raised from 5 seconds by the owner, 2026-12-30), unless
  `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` says otherwise. The service sets it on the migration
  transaction; the SQL files do not. The
  migration waits that long for a source transaction that holds the table. While it waits, every new write
  to that table waits behind it. After 30 seconds the migration fails, the process ends, and the pod's
  restart is the retry.
- **The build takes no lock for each eagle.** `board.sync_eagle_rows` takes one advisory lock for each eagle.
  The build calls `board.write_eagle_rows` directly, which takes none. This is safe only because the table
  locks already keep every other writer out: the `SHARE` locks on the source tables, and a
  `SHARE ROW EXCLUSIVE` lock on `board.eagle_row` that makes a running queue drain wait. Do not call
  `board.write_eagle_rows` anywhere else without such locks.
- **The build fails when the result is not complete.** At its end it compares the number of flat rows with
  the number of eagles, and raises an error when they differ. The whole start then rolls back.
- **The build empties the sync queue.** Every eagle was just written, so the queued work is done.
- **The indexes of the flat table are created after it is filled** (`board_finish_build`). Filling a table
  that already has ten indexes is slower.
- **The source indexes are created with a plain `CREATE INDEX`** (`board_source_indexes`). `CONCURRENTLY`
  cannot run inside a transaction. Only an index that no existing index already serves is created, and
  writes to its table wait while it builds.
- **The build writes nothing to the change log** (`log_changes => false`). An API service that is already
  polling is therefore not told about the build, and neither about a revert, which empties the table. It
  serves what it holds until it is restarted.
- **The pod's startup check must allow for the build time.** A check that gives up earlier kills the pod, the
  whole install rolls back, and the next start begins it again.

## What was not chosen

- **A build that runs as a job of the service, in committed batches, without the table locks.** Writers would
  not wait. The owner decided against it. **Reason to confirm with the owner.** The writer's reading: rows
  could change under such a build, so it needs a way to catch up afterwards and a marker that says when the
  table is complete.

## What you must do because of this

- **To build again later** there are three ways, all in the migration `board_maintenance`. Each writes
  only the rows that differ, removes the rows of eagles that no longer exist, logs a change for each row it
  corrects, and writes one line to the change log that makes every client check its watched eagles.
  - After the source tables were replaced: deploy a release that raises `timesApplied` of
    `board_source_indexes` and `board_source_triggers`. Its start puts the triggers back and calls
    `board.rebuild_blocking_source_writes`, the function of the initial build, with the same lock and the
    same cost to source writes (`docs/03-board-db.md` 4.6).
  - A row in `board.rebuild_request`: served at the next start under the lock, or in the background by the
    rebuild job, 500 eagles a step with no lock on the source tables.
  - `CALL board.rebuild()` by hand, outside a transaction: the background way in one call. No service
    code calls it.
  Do not revert only `board_initial_build` on a live reality: that empties the flat table and tells the API
  service nothing.
- **Before the first install on a database with real volumes:** measure the build time there, and compare it
  with the timeouts of whatever writes the source tables.
