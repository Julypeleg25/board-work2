# 001. The initial build is a migration that locks source writes

**Status:** in force.
**Applies to:** the migrations `board_source_indexes`, `board_maintenance` (the function
`board.rebuild_blocking_source_writes`), `board_source_triggers` and `board_finish_build` in
`packages/board-db/sql/migrations`.

## The decision

Filling `board.eagle_row` for the first time is the last step of the migration `board_source_triggers`, not a job of
the service. The step is one call of `board.rebuild_blocking_source_writes`. It holds a `SHARE` lock on each of the
11 source tables the flat row is computed from. Reads continue. Writes to those tables wait until the transaction
of the start commits.

## Why

**The flat table must equal the source at one moment.** If source rows could change while the build reads
them, the build could commit a flat row computed from data that was already replaced. Locking writers out
makes the result exact, with no second pass to catch up.

**A first install is all or nothing.** The service applies all the missing migrations of a reality in one
transaction (`docs/03-board-db-migrations-and-jobs.md` 4.3). So the tables, the functions,
the triggers, the build and the indexes commit together, or none of them exists. There is never a database in
which the triggers are live and the flat table is half built.

**No separate "ready" flag is needed.** A database that records the migration `board_source_triggers` is built. The
API service does not read the migration record: it serves whatever the flat table holds.

## The price

**Source writes wait for most of the first install:** from the first migration that locks a source table to the
commit after the indexes of the flat table. That migration is `board_source_indexes` for a table that lacks one of
the indexes the Board needs, and `board_source_triggers` for the others. Creating a trigger also locks its table
against writes, so all 15 tables that carry triggers wait, not only the 11 the build reads.

**A writer whose statement or lock timeout is shorter than that wait fails** during the install.

**The price is paid again each time `board_source_triggers` is applied again,** which is what happens after the
source tables were replaced (decision 010). When a table still has the Board's triggers or indexes at that moment,
they are dropped first. PostgreSQL locks a table against reads too when it drops a trigger or an index of it, so
reads of that table wait until the commit as well, also on the replica. Tables that were just replaced carry no
Board triggers, and this does not concern them.

## Details that are easy to break

- **The locks are taken with a 30 second timeout**, unless `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` says otherwise.
  The service sets it on the migration transaction; the SQL files do not. For each lock, the migration waits that
  long for a source transaction that holds the table. While it waits, every new write to that table waits behind it.
  When the time is over the migration fails, the process ends, and the pod's restart is the retry.
- **The build takes no lock for each eagle.** `board.sync_eagle_rows` takes one advisory lock for each eagle.
  The build calls `board.write_eagle_rows` directly, which takes none. This is safe only because table
  locks already keep every other writer out: the `SHARE` locks on the source tables, and a
  `SHARE ROW EXCLUSIVE` lock on `board.eagle_row` that makes a running queue drain wait. Never call
  `board.write_eagle_rows` without either these table locks or the lock of each eagle
  (`docs/02-flat-table-sync-and-triggers.md` 4.1).
- **A new source table of the flat row is added to the `LOCK TABLE` list** of
  `board.rebuild_blocking_source_writes`. The list is written out by hand. A table that is missing from it can change
  during the build.
- **`ANALYZE` runs before the build,** and the pending lists of the GIN indexes are cleaned. Without these two steps
  a build on tables that were just created and filled runs many times longer, with source writes waiting
  (`docs/03-board-db-migrations-and-jobs.md` 4.6).
- **The build fails when the result is not complete.** At its end it compares the number of flat rows with
  the number of eagles, and raises `board rebuild failed` with the two numbers when they differ. The whole start of
  that reality then rolls back.
- **The build empties the sync queue.** Every eagle was just written, so the queued work is done. Rows that a running
  drain holds are left to it.
- **The indexes of the flat table are created after it is filled** (`board_finish_build`). Creating each of the ten
  once is cheaper than maintaining it for every row of the load.
- **The source indexes are created with a plain `CREATE INDEX`** (`board_source_indexes`). `CONCURRENTLY`
  cannot run inside a transaction. Only an index that no existing index already serves is created, and
  writes to its table wait while it builds.
- **The first build writes nothing to the change log.** The migration passes `log_changes => false` when the flat
  table is empty, because no board is open on it then. When the flat table already holds rows it passes `true`, and
  each corrected row is logged, so open boards follow.
- **The pod's startup check must allow for the build time.** The service listens only after the build. A check that
  gives up earlier kills the pod, the install rolls back, and the next start begins it again.

## What was not chosen

- **A build that runs as a job of the service, in committed batches, without the table locks.** Writers would
  not wait. Rows could change under such a build, so it needs a way to catch up afterwards and a marker that
  says when the table is complete.

## What you must do because of this

- **Before the first install on a database with real volumes:** measure the build time there, and compare it
  with the timeouts of whatever writes the source tables.
- **To build again later** there are two ways, both in the migration `board_maintenance`. On a flat table that holds
  rows, each writes only the rows that differ, removes the rows of eagles that no longer exist, logs a change for
  each row it corrects or removes, and writes one line to the change log that makes every client check its watched
  eagles.
  - **After the source tables were replaced:** deploy a release that raises `timesApplied` of
    `board_source_indexes` and `board_source_triggers`. Its start puts the indexes and triggers back and calls
    `board.rebuild_blocking_source_writes`, the function of the first build, with the same locks on the source
    tables (`docs/03-board-db-migrations-and-jobs.md` 4.6).
  - **When the triggers are there and flat rows are wrong:** `CALL board.rebuild()` by hand, outside a transaction.
    It commits after every 500 eagles and takes no lock on the source tables. The service does not call it
    (`docs/07-monitoring-and-repair.md` 5.2).
