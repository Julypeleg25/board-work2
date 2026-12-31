# 009. Migrations are applied at the start of the service, from one committed file

**Status:** in force.
**Applies to:** `packages/board-db/sql/migrations/`, `packages/board-db/sql/migrations.json`,
`BoardMigrations`, and the package `@herd/sql-migrations`.

## The decision

`sql/migrations.json` lists every migration with the state it must be in, `up` or `down`, and optionally a
`timesApplied` number. At each start the database service brings every reality to that state, one reality after
another, in **one transaction** for each: it reverts what must be reverted, the last one first, then applies what is
missing, in order.

There is no command line for the migrations. The way to apply, revert or apply again is to change the
file and deploy the service.

## Why

**The file is committed,** so a change of state is reviewed and deployed like code, and it applies to every
reality.

**The file and the database cannot disagree.** With a command line, someone could apply or revert without
the file. The next start would then undo it, or fail on it, in a database nobody expected.

**One transaction means a start changes everything in a reality or nothing.** A failure rolls that reality back, the
reverts included, and the service does not start. A database is never left between two states.

**`timesApplied` gives "do it again" without a new migration.** The triggers and indexes the Board puts on
the source tables go when those tables are replaced. Raising the number reverts that migration and applies
it again. A start with the same number does nothing, and a lower number is ignored (decision 010).

## The price

- **A failed migration keeps the service from starting,** in every reality. When the cause passes by itself, such as a
  table in use for longer than the lock timeout, the pod's restart is the retry. Otherwise a release must fix it.
- **The realities can differ after a failure.** Each has its own transaction. Those migrated before the failed one keep
  the new state, and those after it keep the old one, until a start succeeds.
- **A first install holds source writes** from the first migration that locks a source table until the
  commit (decision 001).
- **Reverting one migration needs a deployment,** and so does applying it again.
- **The service does not know which migration depends on which.** Whether a revert from the middle of the list is safe
  depends only on that migration's `down.sql` and on what still uses its objects. Read it before you set the state to
  `down` (`packages/board-db/docs/10-board-sql-migration-procedures.md` section 6).

## What breaks if you change it

- **Editing a migration that a database has applied:** that database does not get the change, and
  a new database gets it. The two then differ under the same migration name. The change must
  be a new migration (`packages/board-db/docs/10-board-sql-migration-procedures.md` section 5).
- **A name that is missing from the file, extra, repeated or out of order** fails the start, before any database is
  touched.
- **Deleting the folder of a migration that is applied somewhere** fails the start in that reality. The same happens
  when an older release, without that folder, is deployed again. First deploy a release that sets the migration to
  `down` (the same document, section 7).
- **Running a SQL file by hand without changing the migration record:** the record no longer says what the database
  holds, and the next start acts on the record. The way to do both together is section 9 of the same document.
- **A transaction for each migration, not for the start:** a failure half way stays in the database. A start that
  reverts `board_source_triggers` to apply it again could stop after the revert, and the source tables would be left
  without the Board's triggers.

More: `docs/03-board-db-migrations-and-jobs.md` section 4, and
`packages/board-db/docs/10-board-sql-migration-procedures.md`.
