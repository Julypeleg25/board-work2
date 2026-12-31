---
name: change-board-sql
description: Change anything the Board installs in the database (a function, procedure, trigger function, trigger, index, grant or table of the `board` schema) by changing its migration in `packages/board-db/sql/migrations`. Use when asked to fix, change, add or remove board SQL. Not for adding a flat-row column, which has its own skill.
---

# Change board SQL

Everything the Board installs in the database is a migration: a folder in
`packages/board-db/sql/migrations` with an `up.sql` that applies it and a `down.sql` that reverts it. The
file `packages/board-db/sql/migrations.json` says which state each folder must be in, and the database
service brings every database to that state at its start.

Read first: `docs/12-changing-the-board-sql.md`. Background: `docs/02-board-database.md`.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Change only what was asked.** No clean-ups of nearby SQL.
- **The names in this repository are correct.** If a table or column name in the request differs from the
  SQL, report it. Do not rename anything.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Stop here if one of these is true

- **You do not know whether a database outside the tests has applied the migrations.** **STOP** and ask the
  owner. The repository cannot tell you.
- **A database outside the tests has applied them.** **STOP.** The service applies a migration once for each
  database, by its folder name. A changed file then changes nothing in that database, and nothing reports
  it. The change needs a new migration (`docs/12-changing-the-board-sql.md` section 5). The steps for that
  are not written as a skill, and the owner decides them.
- **The change is a new column of `board.eagle_row`.** Use the skill `add-flat-row-column`.
- **The change is meant to put triggers or indexes back after the source tables were replaced.** **STOP.**
  No SQL change is needed for that. The change is in `packages/board-db/sql/migrations.json`: raise
  `timesApplied` of `board_source_indexes` and `board_source_triggers` by one
  (`docs/12-changing-the-board-sql.md` 6.1). Say so and ask whether that is what is wanted.

## Step 1. Find the migration

Search the migrations for the object's name:

```
git grep -n "board.<name>" -- packages/board-db/sql/migrations
```

Each object is created in exactly one `up.sql`. That file is your starting text. Do not write a function
from memory.

| Migration | What it holds |
|---|---|
| `board_schema` | The schema |
| `board_tables` | `board.eagle_row`, `board.change_log`, `board.eagle_sync_queue`, `board.rebuild_request`, and the comments on their columns |
| `board_indexes` | The indexes of the change log and the sync queue |
| `board_source_indexes` | `board.required_source_indexes()`, `board.missing_source_indexes()`, `board.create_missing_source_indexes()` and the indexes on the source tables |
| `board_row_sync` | `board.selection_keys`, `board.changed_fields`, `board.write_eagle_rows`, `board.sync_eagle_rows` |
| `board_sync_queue` | `board.sync_or_queue_eagles`, `board.sync_queued_eagles` and the functions they call |
| `board_source_lookups` | The functions that find the eagles of a changed source row |
| `board_entity_trigger_functions`, `board_membership_trigger_functions`, `board_notification_trigger_functions` | The trigger functions |
| `board_source_triggers` | `board.expected_source_triggers()`, `board.missing_source_triggers()`, `board.create_missing_source_triggers()` and the triggers |
| `board_maintenance` | `board.rebuild`, `board.rebuild_blocking_source_writes`, `board.rebuild_next_eagles`, `board.restore_on_source_tables`, `board.delete_expired_change_log_rows` |
| `board_initial_build` | The first fill of `board.eagle_row` |
| `board_finish_build` | The indexes of `board.eagle_row` |

Each folder's name begins with a number. The numbers give the order in which the migrations are applied.

## Step 2. Change the migration

Change `up.sql`, and change `down.sql` so that it still removes exactly what `up.sql` creates.

Do not write `BEGIN` or `COMMIT`: the service runs every migration of a start in one transaction. Do not
write `SET lock_timeout`: the service sets it for that transaction from its configuration.

### A function or procedure

Change the statement where it is. Then:

- **You changed the argument list:** `down.sql` names the function with its argument types
  (`DROP FUNCTION board.write_eagle_rows(text[], boolean);`). Change that line to match.
- **Look for callers.** Search for the object's name in the other migrations, `packages/board-db/src`,
  `packages/service/src`, both packages' `test` folders, `scripts`, `tools` and `docs`. These read board SQL
  by name or signature today:

  | Reader | What it expects |
  |---|---|
  | `packages/board-db/src/database/jobs/create-board-jobs.ts` | `board.sync_queued_eagles(integer)`, `board.delete_expired_change_log_rows(integer, interval)` and `board.rebuild_next_eagles(integer)`, each returning one number |
  | `packages/board-db/src/database/migrations/board-migrations.constants.ts` | `board.restore_on_source_tables(integer)`, returning a boolean |
  | `packages/board-db/src/database/source-tables/source-tables-report.constants.ts` | `board.missing_source_triggers()` and `board.missing_source_indexes()`, with the columns `source_schema` and `source_table` |
  | `packages/service/src/database/change-log/` | The columns of `board.change_log`, the values of `kind` and the bits of `impact` |
  | `packages/board-db/src/database/jobs/board-jobs.constants.ts` | The columns `failed_attempts` and `created_at` of `board.eagle_sync_queue`, read after every drain |
  | `tools/sql/verify-board-query-metadata.mjs` | The text of `CREATE TABLE board.eagle_row`, `board.changed_fields`, `board.write_eagle_rows` and `board.on_eagle_change` |

  The full list is in `docs/10-change-impact.md` section 1. Change every caller in the same piece of work.
  **STOP** if a caller is outside this repository.

### A new trigger function

- Write it as the existing ones in `board_entity_trigger_functions`: `RETURNS trigger`,
  `LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp`, schema-qualified names
  everywhere inside, `RETURN NULL` at the end.
- It reads the statement's rows from `old_rows` and `new_rows`, finds the affected eagle ids, and passes them
  to `board.sync_or_queue_eagles`. It never writes `board.eagle_row` itself.
- After the `CREATE`, add `REVOKE ALL ON FUNCTION board.<name>() FROM PUBLIC;`.
- Add `DROP FUNCTION board.<name>();` to the `down.sql` of the same migration.
- **A lookup in a source table by a column that has no index** makes every source write scan that table.
  The lookups and their indexes are listed in `board.required_source_indexes()` (`board_source_indexes`).
  **STOP** and ask before adding a row there: it creates an index on a source table.

### Adding or removing triggers

The triggers are not written one by one. They are created from the rows of
`board.expected_source_triggers()` in `board_source_triggers`: three triggers for each row (after insert,
after update, after delete), all `ENABLE ALWAYS`. `board.create_missing_source_triggers()` creates the
ones that are not there; only the migration calls it. The `down.sql` reads the same list. The `up.sql`
ends by adding a row to `board.rebuild_request`, so that the start which applies it also computes every
flat row again.

- **Add:** one row: schema, table, name prefix, function name, argument. A second set on the same table
  needs another name prefix.
- **Remove:** delete the row.
- **If a database outside the tests has applied the migration** (Step 0 stops you today if one has): the
  changed list takes effect only when `timesApplied` of `board_source_triggers` is raised in
  `sql/migrations.json` (`docs/12-changing-the-board-sql.md` 6.1).
- **A new table the flat row is computed from** also goes into the lock list of
  `board.rebuild_blocking_source_writes` (`board_maintenance`).
- **Then change the count.** Nineteen rows make 57 triggers today. The number is written in:
  - `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts`, which also holds 54:
    the count after the fox table, with its three triggers, was replaced
  - `docs/02-board-database.md`, `docs/03-board-db.md`, `docs/08-not-built.md`, `docs/09-operations.md`,
    `docs/10-change-impact.md`, `docs/12-changing-the-board-sql.md` and
    `docs/AGENT-bring-docs-into-the-actual-repo.md`

### An index

- **On `board.eagle_row`:** a `CREATE INDEX` in the `up.sql` of `board_finish_build` and its `DROP INDEX` in
  the `down.sql`. An index is not limited to eagles that have a moose: the board also returns eagles without
  one.
- **On `board.change_log` or `board.eagle_sync_queue`:** in `board_indexes`, both files.
- **On a source table:** **STOP** and ask. It is a row of `board.required_source_indexes()`, and the index is
  built on a table the replicator writes.

### A table change other than a column of the flat row

In `board_tables`, both files. A changed column of `board.change_log` is read by the API service: see the
callers above.

## Step 3. Prove it

Run these from the repository root, in this order. Each must pass before the next.

1. `npm run typecheck`
2. `npm run build:board-db`, then `npx vitest run`
3. The integration tests, **only if the person who asked agreed to run them, and gave you a disposable
   database.** On a database marked as the disposable test database they drop the schemas `board`, `herd`,
   `zoo` and `upstream`, source tables and data included, and build them again from a fixture. Read
   `docs/07-development.md` section 6.2 first. **STOP** if you were not told which database to use; never
   choose one yourself. Then: `npm run test:integration`.

   If they were not run, say so in the first line of the report: the changed SQL was then **not executed
   anywhere**. Steps 1 and 2 read the SQL as text and do not run it.

If a command fails, fix the cause. Do not weaken a check. If you cannot make it pass, STOP and report the
output.

## Step 4. Tests for the change

- **Changed behaviour of a function:** add or change a case in an integration spec under
  `packages/board-db/test` or `packages/service/test`. Test names are sentences that say what the code does.
- **A changed trigger count:** step 2 names the test.

## Step 5. Report

- The migration you changed, and what the change is.
- For a function: whether the signature changed, and the line of `down.sql` you changed for it.
- Every caller you changed, and every caller you found and did not change, with the reason.
- The output of each command of step 3, and which of them were not run.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## What this skill does not cover

- A new column of the flat row: the skill `add-flat-row-column`.
- A change to a database that already applied the migrations.
- Removing the Board from a database: `docs/12-changing-the-board-sql.md` section 8.
- Roles and their passwords.
