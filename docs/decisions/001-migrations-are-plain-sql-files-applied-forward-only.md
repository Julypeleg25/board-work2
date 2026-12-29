# 001. Migrations are plain SQL files, applied forward only by Knex

**Status:** in force. Decided 2026-12-28.
**Applies to:** `packages/eagles-db/sql/migrations`, `packages/eagles-db/src/migrate`.

## The decision

Everything that is installed in the database is a numbered SQL file in `packages/eagles-db/sql/migrations`:
tables, indexes, functions, procedures, triggers, views, the initial build and privileges. The database service
applies the files in name order with Knex, each file once.

Three rules follow:

1. **A file is never edited after it is merged.** A change is a new file.
2. **There are no `down` files.** An undo is a new file that does the reverse.
3. **A changed function is a new file that holds the whole `CREATE OR REPLACE` statement again.** The body in
   force is the one in the last file that touched it.

## Why

The Board's migrations used to be applied by Hasura. Three things about that were a problem:

- Hasura applies only `up` at start. Changing a migration that had already run meant a manual down and up with
  the CLI, in every environment.
- Two Hasura pods apply the same list with no lock between them.
- There were two install paths, Hasura for deployed databases and a `psql` sequence for the local one. The
  local database drifted from the deployed shape without anyone noticing.

With forward-only files a change never needs a manual step: it is one more file on top, and every database,
local or deployed, goes through the same runner.

The files are plain SQL, not JavaScript migrations. A small migration source (`sql-migration-source.ts`) hands
them to Knex.

## What was not chosen

- **A step of our own that re-applies function files when they change.** It would let a function live in one
  file that is edited in place. The owner decided that everything goes through Knex and there is no such step.
  **Reason to confirm with the owner.** The writer's reading: with one mechanism, the list of applied
  migrations says exactly what is installed.
- **`down` files.** An undo is a new migration. Removing the Board completely is a separate script for an
  operator, `db/board/99-board-uninstall.sql`. **Reason to confirm with the owner.**
- **JavaScript migration files.** **Reason to confirm with the owner.** The writer's reading: the content is
  SQL, and the same files were SQL before the move to Knex.

## What you must do because of this

- **To change a function, trigger function or view:** add a new file with the complete new definition. Find
  the current definition in the last migration that contains it, or read it from the database with
  `pg_get_functiondef`.
- **When you change a function's arguments or return type:** also `DROP FUNCTION` the old signature in the same
  file. `CREATE OR REPLACE` with different arguments creates a second function beside the old one, and with a
  different return type it fails.
- **When you add or remove a trigger:** change `EXPECTED_TRIGGER_COUNT` in
  `packages/eagles-db/src/verify/verify.constants.ts` in the same change. The verify fails until the number
  matches.
- **Give a new file a name that sorts after every existing one.** Knex does not refuse a new file that sorts
  before an applied one; it runs it.

## What Knex does and does not protect

| Case | Result |
|---|---|
| The database holds a migration this build does not have | Knex refuses to start. |
| Two runners start at once | The second waits on a session advisory lock, then finds nothing to do. |
| A runner was killed in the middle and left the Knex lock set | The next runner frees it, under the advisory lock. |
| An applied file was edited later | **Not detected.** Kept out by review. |
| A new file sorts before an applied one | **Not detected.** Knex runs it. Kept out by review. |

All pending migrations of one run are applied in a single transaction, so a run either applies all of them or
none. [Decision 002](002-initial-build-is-a-migration-that-locks-source-writes.md) depends on this.
