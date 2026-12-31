# Owner's list: what is still to do

This file is for the owner only. It is not one of the documents for developers, it is not given to the agent
that brings the documents into the actual repo, and nothing in `docs/` points at it.

It holds what is not built or not fixed and may need work. What was decided against is written where the
decision is: in the section "What the design costs" of `docs/02`, `docs/03` and `docs/04`, and in
`docs/decisions/`. Questions that only production can answer are in `OPEN_PRODUCTION_QUESTIONS.md`.

## Not built

### 1. Repairing a replacement of the source tables without a release

Built: a release raises `timesApplied` of the migrations `board_source_indexes` and
`board_source_triggers`; its start applies them again, which puts the indexes and triggers back, and
computes every flat row again. While the service runs it reports missing triggers every minute
(`docs/03-board-db-migrations-and-jobs.md` 4.6 and section 6).

**Not built:** a repair by the running service, or by a restart alone. From the replacement until that
release is deployed, no change reaches the flat table. This is on purpose (owner, 2026-12-31): what is done
to the source tables is written in a migration and asked for in `sql/migrations.json`, not worked out by
the service from what it finds; and a replacement can come with a new structure that only a new release
knows.

**The replacement itself** is not part of this repository's code. The new function, its test and its open
questions are in the folder `replicator-table-replacement/`.

### 2. A migration that changes the flat row in a database that has applied the migrations

Built: the way to give existing rows a new value. A migration that needs every flat row computed again calls `board.rebuild_blocking_source_writes` itself, as `board_source_triggers` does
(`docs/03-board-db-migrations-and-jobs.md` 4.6). A rebuild in the background, without a lock on source
writes, was built and removed on 2026-12-31 (owner: too complex); it is in git history, commit `4575d88`.

**Not built:** such a migration itself. No database outside the tests has applied the migrations, so every
change is made in the existing files (`packages/board-db/docs/10-board-sql-migration-procedures.md` section 4). The skill `add-flat-row-column` stops when a database has applied them.

### 3. A regular measurement of flat rows that are wrong

Nothing counts the flat rows that differ from what the sync would compute, and neither service compares a
flat row with its source. `CALL board.rebuild()` corrects such rows and returns no count of them.

**Today:** a flat row that is wrong, for instance after the overlap of "Two overlapping writes" below, is found only if someone compares
it with the source rows by hand (`docs/07-monitoring-and-repair.md` section 4, step 4).

### 4. Limits on what one client can ask for

There is no limit on the number of subscriptions on a socket, on the number of eagles a socket watches, or on
the length of an id list in a request. The service sets no size limit on a WebSocket message either, on purpose; an HTTP request body is limited to 16 MiB. The
one limit on a result is `HERD_BOARD_RESULT_LIMIT`, on the eagles in a board result.

**Today:** one client can open any number of live queries, each of which the service runs again on a matching
change.

### 5. Checks that are not part of the build

Nothing in the build checks the migration folders: that a folder was not changed after it was applied
somewhere, or that the number of triggers is the expected one. A changed folder is the costly one: a database that already applied it never gets the change.

What exists:

- At its start the database service refuses a `sql/migrations.json` that does not list every folder once, in
  order.
- An integration test (`board-migrations.integration.spec.ts`) asserts the number of triggers. It needs a
  database, so it is not part of `npm run typecheck`.
- Nothing checks that an applied migration was not changed. The skill `change-board-sql` stops and asks
  when a database outside the tests has applied the migrations.

The other list checks run in `npm run typecheck` (`check:api-lists`): a filter in every place, the API enums
against the models, and the operations against the resolvers.

### 6. The new replacement of the source tables

Designed in a conversation on 2026-12-31, not written. One function in one transaction: check that every
table exists on the side, lock the live tables in a fixed order under a lock timeout, save and drop the
views, move each live table to the backup schema and each side table into its place (`ALTER TABLE ... SET
SCHEMA`, no row is copied), give the new table the old owner and grants, create the views again.

Still open before it can be written:

- Whether the source tables have foreign keys. Until known, the function fails when it meets one.
- How a replacement is undone, and that the undo must raise `timesApplied` too.
- Row security policies, column-level grants and materialized views are not in the design.
- The triggers of the other service are left alone: that service puts them back itself (owner, 2026-12-31).

## Known, and not fixed

### 1. Two overlapping writes

When two transactions change both ends of one link at the same time, each trigger misses the other's
uncommitted row, and a flat row can stay wrong. A fix is not built: it would
add a write to every statement on a parent table, and writers that overlap this way have not been shown to
exist in production.

**Today:** the case is possible, and nothing counts how often it happens (Not built, 3).

**Not in the documents for developers** (owner, 2026-12-31). `CALL board.rebuild()` corrects such a row.

### 2. From the review of the database service

- Shutdown does not wait for a job that is running.
- Two pods that start at the same moment were not tried again since the migrations and the rebuild became
  one transaction.

### 3. The metadata check and a geometry column of `herd.eagle`

`tools/sql/verify-board-query-metadata.mjs` does not recognise a comparison written through
`public.ST_AsEWKB(...)` in `board.on_eagle_change`, and would report the column as not watched. There is no such
column today. Whoever adds one must teach the check that form first.

### 4. A polygon with fewer than three points

`boardFiltersSchema` accepts a polygon with any number of points. With none, building the SQL throws. With one
or two, PostGIS is expected to refuse the shape (not run). The service retries every second, and the client
gets no result and no error while the board is open.

The fix is `.min(3)` on the inner list of `polygons`, with tests for 0, 2 and 3 points and a line in document 05.
The client then gets `BAD_USER_INPUT`. Left for later by the owner on 2026-12-31.

**The same failure with `latestEventAt`.** The schema accepts any two texts, such as `['x', 'y']`. PostgreSQL is
expected to refuse them as times (not run), and the board waits in the same way. The fix is to check in the
schema that both texts are ISO times with an offset, as its error message already says.
