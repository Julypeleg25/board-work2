---
name: change-board-sql
description: Change anything the Board installs in the database (a function, procedure, trigger function, trigger, view, index, grant or table of the `board` schema) by adding a new forward-only migration file. Use when asked to fix, change, add or remove board SQL. Not for adding a flat-row column, which has its own steps.
---

# Change board SQL

> **STOP: this skill is out of date. Do not follow it.** It describes migrations as numbered `.sql` files that
> are never edited, with a new file for every change. The migrations are now folders with an `up.sql` and a
> `down.sql`, rendered from the board kit and listed in `packages/eagles-db/sql/migrations.json`
> (`docs/03-eagles-db.md` section 4). The steps below and the scripts of `change-board-sql` do not fit them.
> Ask the owner how to make the change; do not work it out from this text.

Everything the Board installs in the database is a numbered SQL file in
`packages/eagles-db/sql/migrations`. The files are applied in name order, each once, and **never edited after
they are merged**. A change is always a new file.

Background, if you need it: `docs/decisions/001-migrations-are-plain-sql-files-applied-forward-only.md`,
`docs/02-board-database.md`, and `docs/03-eagles-db.md` section 4.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Never edit, rename or delete an existing migration file.** Not to fix a typo, not to reformat.
- **Change only what was asked.** No clean-ups of nearby SQL.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Stop here if the change is one of these

- **A new column of `board.eagle_row`.** Use the skill `add-flat-row-column` instead. It has the six places
  that must agree.
- **Creating `board.eagle_row` again, or changing its columns without the word `COLUMN`**
  (`ALTER TABLE ... ADD <name>`). **STOP.** `tools/sql/verify-board-query-metadata.mjs`, which is part of
  `npm run typecheck`, reads the table from its one `CREATE TABLE` and from later `ADD COLUMN`,
  `DROP COLUMN` and `RENAME COLUMN` statements only.
- **Putting triggers back after the source tables were replaced.** **STOP.** That operation is not designed
  yet.
- **A change whose migration would rebuild the flat table on a live database.** **STOP** and ask: it locks
  source writes for the whole build (`docs/decisions/002-...`).

## Step 1. Find the definition that is in force

For a function, procedure or view, run from the repository root:

```
node .opencode/skills/change-board-sql/scripts/show-current-definition.mjs board.<name>
```

It prints the statement from the last migration that defines the object, and which migrations defined it
before. This is your starting text. Do not start from an older file, and do not write the function from
memory.

## Step 2. Create the new file

- **Name:** the next number, four digits, then lower-case words with dashes that say what the file does, then
  `.sql`. After `0007-board-source-index.sql` comes `0008-<words>.sql`. The name must sort after every
  existing file.
- **First line:** the comment the other files have, with this file's name in it.
- **Then a comment that says what the file changes and why,** in one to three lines. The SQL files carry such
  comments; a later reader has only this file to learn why the definition changed.
- **If the file touches a source table** (creates a trigger or an index on one, or locks one): begin with
  `SET LOCAL lock_timeout = '5s';`. On a busy table the migration then fails at once and the pod's restart
  retries it, instead of queueing behind writers.

One file holds one change. All pending files of a run are applied in one transaction, so do not write
`BEGIN`, `COMMIT`, or `CREATE INDEX CONCURRENTLY`.

## Step 3. Write the change

### A function, procedure or view

Paste the whole statement from step 1 and change it. The file must hold the **complete**
`CREATE OR REPLACE` statement. The definition in force is the one in the last file that defines it.

- **You changed the argument list** (added, removed, retyped or reordered an argument): add, before the
  `CREATE`, a `DROP FUNCTION board.<name>(<old argument types>);` (or `DROP PROCEDURE`). Without it the old
  one stays and both exist.
- **You changed the return type:** the same `DROP` is required, or the `CREATE OR REPLACE` fails.
- **A view whose columns changed** other than by adding columns at the end: `DROP VIEW` first.

Then look for callers. Search `packages/eagles-db/src`, `packages/service/src`, both packages' `test`
folders, `scripts`, `tools`, `db`, `docs` and the other migrations for the object's name. The integration
tests call board functions by name and signature, and nothing but running them shows a stale call. These read board SQL by name or signature today:

| Reader | What it expects |
|---|---|
| `packages/eagles-db/src/maintenance/maintenance.constants.ts` | `board.sync_queued_eagles(?)` and `board.delete_expired_change_log_rows(?)`, each returning one value named `handled_rows` |
| `packages/eagles-db/src/verify/verify.constants.ts` (`BOARD_CATALOG_SQL`) | The exact signatures `board.sync_eagle_rows(text[])`, `board.sync_queued_eagles(integer)`, `board.delete_expired_change_log_rows(integer, interval)`, and the three tables |
| `packages/service/src/database/change-log/change-log.queries.ts` | The columns of `board.change_log` |
| `packages/service/src/database/change-log/change-event.constants.ts` | The values of `kind` and the bits of `impact` in `board.change_log` |

Change every caller in the same piece of work. **STOP** if a caller is outside this repository.

### A new trigger function

- Write it as the existing ones in `0003-board-source-triggers.sql`: `RETURNS trigger`,
  `LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp`, schema-qualified names
  everywhere inside, `RETURN NULL` at the end.
- It reads the statement's rows from `old_rows` and `new_rows`, finds the affected eagle ids, and passes them
  to `board.sync_or_queue_eagles`. It never writes `board.eagle_row` itself.
- After the `CREATE`, add `REVOKE ALL ON FUNCTION board.<name>() FROM PUBLIC;`. The loop that does this in
  `0003` ran once and does not cover a later function.

### Adding or removing triggers

- **Add:** `SELECT board.install_source_triggers('<schema>', '<table>', 'board.<function>');`. It creates the
  three triggers (insert, update, delete) and sets them `ENABLE ALWAYS`. Do not write `CREATE TRIGGER`
  yourself. A second set on the same table needs `trigger_name_prefix => '<prefix>'`.
- **Remove:** `DROP TRIGGER` for each of the three names: `<prefix>_after_insert`, `<prefix>_after_update`,
  `<prefix>_after_delete`.
- **Then change the count and the list.** Each installation is three triggers. `check-migrations.mjs`
  compares the count only with `EXPECTED_TRIGGER_COUNT`, and not at all once any migration holds
  `DROP TRIGGER`; the rest of this list is yours to keep right.
  - `EXPECTED_TRIGGER_COUNT` in `packages/eagles-db/src/verify/verify.constants.ts`
  - `packages/eagles-db/test/migrate/migrate.integration.spec.ts` (the trigger count it expects)
  - `packages/eagles-db/test/verify/verify.integration.spec.ts` (the count appears inside expected texts,
    such as `57 of 57 installed`, and in the "lost its triggers" case)
  - `db/checks/board-expected-triggers.sql`: the list of installations by table and function. The API
    service's install test and `scripts/database.mjs` compare the database with it.
  - The number written in `docs/01-overview.md`, `docs/02-board-database.md`, `docs/03-eagles-db.md` and
    `docs/09-operations.md`

  A wrong count ends the service at start: the first verify fails.

### An index, a grant, a data fix, a table change

Plain SQL in the new file. `CREATE INDEX` on a table that is written while the migration runs makes those
writes wait until it ends. **STOP** and ask before adding an index to a source table.

## Step 4. Prove it is complete

Run these from the repository root, in this order. Each must pass before the next.

1. `node .opencode/skills/change-board-sql/scripts/check-migrations.mjs --base <branch the work merges into>`
   Checks the file names and numbers, that no existing migration was changed, that a changed argument list
   has its `DROP`, and that the trigger count matches the verify. Without `--base` it compares with `main`.
2. `npm run typecheck`
3. `npx vitest run`
   The unit tests.
4. The integration tests of the database service, **only if the person who asked agreed to run them, and
   gave you a disposable database.** The tests refuse a database that is not marked as the disposable test database. On one that is, they drop the schemas `board`, `herd`, `zoo` and `upstream` of the
   database in `HERD_PG_URL`, source tables and data included, and build them again from a fixture. Read
   `docs/07-development.md` section 6.2 first. **STOP** if you were not told which database to use; never
   choose one yourself. Then: `npm run build:eagles-db`, and
   `npx vitest run --config vitest.integration.config.ts packages/eagles-db`.

   If they were not run, say so in the report: the SQL of the new file was then **not executed anywhere**.

If a command fails, fix the cause. Do not weaken a check. If you cannot make it pass, STOP and report the
output.

## Step 5. Tests for the change

- **Changed behaviour of a function:** add or change a case in the integration spec that covers it under
  `packages/eagles-db/test`. Test names are sentences that say what the code does.
- **Every new migration file must be added to `packages/eagles-db/test/migrate/migrate.integration.spec.ts`:**
  its name at the end of `MIGRATIONS`, `LAST_MIGRATION` set to it, and the number in `PROBE` raised so that it
  still sorts after the last real file. Without this the test fails. It needs no other test for being
  applied.
- **A changed function** changes its recorded fingerprint in `db/checks/local-expected.json`, which
  `npm run schema:check` compares. Say so in the report; do not edit that file by hand.

## Step 6. Report

- The new file's name and what it changes.
- For a function: which file held the definition you started from, and whether the signature changed.
- Every caller you changed, and every caller you found and did not change, with the reason.
- The output of each command of step 4, and which of them were not run.
- Anything you were unsure about. Nothing silent.

## What this skill does not cover

- A new column of the flat row.
- Removing the Board from a database: that is the operator script `db/board/99-board-uninstall.sql`.
- Roles and their passwords.
