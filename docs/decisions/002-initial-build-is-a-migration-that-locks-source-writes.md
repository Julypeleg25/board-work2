# 002. The initial build is a migration that locks source writes

**Status:** in force. Decided 2026-12-28.
**Applies to:** `packages/eagles-db/sql/migrations/0005-board-initial-build.sql`, `0006-board-row-indexes.sql`,
`0007-board-source-index.sql`.

## The decision

Filling `board.eagle_row` for the first time is migration `0005`, not a job of the service. While it runs it
holds a `SHARE` lock on every source table that has a Board trigger. Reads continue. Writes to those tables
wait until the migration run commits.

## Why

**The flat table must equal the source at one moment.** If source rows could change while the build reads
them, the build could commit a flat row computed from data that was already replaced. Locking writers out
makes the result exact, with no second pass to catch up.

**A first install is all or nothing.** Knex applies all pending migrations in one transaction
([decision 001](001-migrations-are-plain-sql-files-applied-forward-only.md)). So the tables, the functions,
the triggers, the build and the indexes commit together, or none of them exists. There is never a database in
which the triggers are live and the flat table is half built.

**No separate "ready" flag is needed.** A database that records migration `0005` is built. The API service is
meant to read the migration record at start and refuse to serve when it is too low; that check is not built
yet.

## The price

Source writes wait for the whole first install: from the creation of the triggers in migration `0003` to the
commit after the indexes.

- Two measurements on INT are recorded in `OPEN_PRODUCTION_QUESTIONS.md`: 88 seconds for the build and the
  indexes at 213,609 eagles, and later (2026-12-15) 30 seconds for the whole install at 213,613 eagles. The
  later one was taken with the earlier set of migration files, not with these seven.
- A writer whose statement or lock timeout is shorter than that fails during the install.
- The time on production volumes has not been measured.

This happens once for each database, at the first install. Later migrations do not rebuild.

## Details that are easy to break

- **The locks are taken with a 5 second timeout.** On a busy table the migration fails at once instead of
  queueing behind the writers, where it would also block every writer that came after it. The process ends
  and the pod's restart is the retry.
- **The build skips the lock for each eagle.** `board.sync_eagle_rows` normally takes one advisory lock for
  each eagle and keeps it to the end of the transaction. One transaction over every eagle would take more
  locks than the server's lock table holds and fail with "out of shared memory". The migration sets
  `board.initial_build` to `on` for its transaction, and the sync skips those locks. This is safe only because
  the table locks already keep every other sync out. Do not set `board.initial_build` anywhere else.
- **The indexes of the flat table are created after it is filled** (migration `0006`). Filling a table that
  already has ten indexes is slower.
- **The source index is created with a plain `CREATE INDEX`** (migration `0007`). `CONCURRENTLY` cannot run
  inside a transaction. On a first install writes already wait. On a database that is already live, this
  index makes writes to `herd.eagle` wait while it builds.
- **The build leaves one row in the change log** that tells an API service that is already polling to fetch
  everything again, and removes the one row it logged for each eagle.
- **The pod's startup check must allow for the build time.** A check that gives up earlier kills the pod, the
  whole install rolls back, and the next start begins it again.

## What was not chosen

- **A build that runs as a job of the service, in committed batches, without the table locks.** Writers would
  not wait. The owner decided against it. **Reason to confirm with the owner.** The writer's reading: rows
  could change under such a build, so it needs a way to catch up afterwards and a marker that says when the
  table is complete. `npm run board:build` still works this way, as a local tool only, for recomputing the
  rows after the test fixture is loaded.

## What you must do because of this

- **To build again later**, for example after the source tables were replaced: add a new migration file. Do
  not re-run or edit `0005`.
- **Before the first install on a database with real volumes:** measure the build time there, and compare it
  with the timeouts of whatever writes the source tables.
