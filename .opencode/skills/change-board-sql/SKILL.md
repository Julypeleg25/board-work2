---
name: change-board-sql
description: Change anything the Board installs in the database (a function, procedure, trigger function, trigger, index, grant or table of the `board` schema) by changing its migration in `packages/board-db/sql/migrations`. Use when asked to fix, change, add or remove board SQL. Not for adding a flat-row column, which has its own skill.
---

# Change board SQL

Everything the Board installs in the database is a migration: a folder in
`packages/board-db/sql/migrations` with an `up.sql` that applies it and a `down.sql` that reverts it. The
file `packages/board-db/sql/migrations.json` says which state each folder must be in, and the database
service brings every database to that state at its start.

Read first: `packages/board-db/docs/10-board-sql-migration-procedures.md`. Background: `docs/02-flat-table-sync-and-triggers.md`.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Change only what was asked.** No clean-ups of nearby SQL.
- **The names in this repository are correct.** If a table or column name in the request differs from the
  SQL, report it. Do not rename anything.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Stop here if one of these is true

- **You do not know whether a database outside the tests has applied the migrations.** **STOP** and ask.
  The repository cannot tell you.
- **A database outside the tests has applied them.** **STOP.** The service applies a migration once for each
  database, by its folder name. A changed file then changes nothing in that database. The change needs a new migration. Its steps are in `packages/board-db/docs/10-board-sql-migration-procedures.md` section 5
  (5.1 to 5.8), not in this skill. Say so and ask before you write one.
- **The change is a new column of `board.eagle_row`.** Use the skill `add-flat-row-column`.
- **The change drops or renames a column of `board.eagle_row`.** **STOP.** No skill covers it, and it is
  not a plain table change: the column is also in `board.changed_fields`, `board.write_eagle_rows`, the
  indexes of `board_finish_build` and `EAGLE_BOARD_ROW_COLUMN`, and the two services are deployed in a fixed
  order. The steps are in `packages/board-db/docs/10-board-sql-migration-procedures.md` 5.6 (drop) and 5.7
  (rename). Say so and ask.
- **The change makes a source column show in the eagle details only** (no board filters, groups or sorts
  by it). Use the skill `add-eagle-detail-field`: it changes the second comparison of a trigger function.
- **The change is meant to put triggers or indexes back after the source tables were replaced.** **STOP.**
  No SQL change is needed for that. The change is in `packages/board-db/sql/migrations.json`: raise
  `timesApplied` of `board_source_indexes` and `board_source_triggers` by one
  (`packages/board-db/docs/10-board-sql-migration-procedures.md` 6.1). Say so and ask whether that is what is wanted.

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
| `board_tables` | `board.eagle_row`, `board.change_log`, `board.eagle_sync_queue`, and the comments on their columns |
| `board_indexes` | The indexes of the change log and the sync queue |
| `board_source_index_and_trigger_lists` | The two lists: `board.required_source_indexes()` and `board.expected_source_triggers()` |
| `board_source_indexes` | `board.missing_source_indexes()`, `board.create_missing_source_indexes()` and the indexes on the source tables |
| `board_row_sync` | `board.selection_keys`, `board.changed_fields`, `board.write_eagle_rows`, `board.sync_eagle_rows` |
| `board_sync_queue` | `board.sync_or_queue_eagles`, `board.sync_queued_eagles` and the functions they call |
| `board_source_lookups` | The functions that find the eagles of a changed source row |
| `board_entity_trigger_functions`, `board_membership_trigger_functions`, `board_notification_trigger_functions` | The trigger functions |
| `board_source_triggers` | `board.missing_source_triggers()`, `board.create_missing_source_triggers()`, the triggers, and the build of the flat table |
| `board_maintenance` | `board.rebuild`, `board.rebuild_blocking_source_writes`, `board.delete_expired_change_log_rows` |
| `board_finish_build` | The indexes of `board.eagle_row` |

Each folder's name begins with a number. The numbers give the order in which the migrations are applied.

## Step 2. Change the migration

Change `up.sql`, and change `down.sql` so that it still removes exactly what `up.sql` creates.

Do not write `BEGIN` or `COMMIT`: the service runs every migration of a start in one transaction. Do not
write `SET lock_timeout`: the service sets it for that transaction from its configuration.

Do not write `CREATE INDEX CONCURRENTLY`. PostgreSQL refuses it inside a transaction, and every way these
files are run is inside one: the service, `scripts/database.mjs` and the fixture of the API service's tests.

### A function or procedure

Change the statement where it is. Then:

- **You changed the argument list:** `down.sql` names the function with its argument types
  (`DROP FUNCTION board.write_eagle_rows(text[], boolean);`). Change that line to match.
- **Look for callers.** Search for the object's name in the whole repository, not only in the folders you
  expect:

  ```
  git grep -n "<name>" -- packages scripts tools performance docs .opencode/skills
  ```

  That covers the other migrations, the `src` and `test` folders of every package (`packages/client/test`
  calls `board.sync_queued_eagles` in an integration test), `packages/board-db/docs`, and the other skills.
  **The search is the list.** The table below is examples of what reads board SQL by name or signature, without the tests:

  | Reader | What it expects |
  |---|---|
  | `packages/board-db/src/database/jobs/create-board-jobs.ts` | `board.sync_queued_eagles(integer)` and `board.delete_expired_change_log_rows(integer, interval)`, each returning one number |
  | `packages/board-db/src/database/source-tables/source-tables-report.constants.ts` | `board.missing_source_triggers()` and `board.missing_source_indexes()`, with the columns `source_schema` and `source_table` |
  | `packages/service/src/database/change-log/` | The columns of `board.change_log`, the values of `kind` and the bits of `impact` |
  | `packages/board-db/src/database/jobs/board-jobs.constants.ts` | The columns `failed_attempts` and `created_at` of `board.eagle_sync_queue`, read after every drain |
  | `tools/sql/verify-board-query-metadata.mjs` | The text of `CREATE TABLE board.eagle_row`, `board.changed_fields`, `board.write_eagle_rows` and `board.on_eagle_change` |
  | `packages/service/test/fixtures/herd-fixture.ts` | The migration folders and `sql/migrations.json`; the setting `board.eagles_per_build_chunk`; `CALL board.rebuild()`; the tables `board.change_log`, `board.eagle_sync_queue` and `board.eagle_row` by name |
  | `scripts/database.mjs` | The migration folders and `sql/migrations.json`; the setting `board.eagles_per_build_chunk` |
  | `performance/writer/source-writer.mjs` | `board.inline_limit()`, and the tables `board.eagle_row` and `board.eagle_sync_queue` by name |

  `docs/08-change-impact-reference.md` section 1 adds what a search for a name cannot find: the texts and
  numbers the two services must agree on (the key prefixes such as `fox:`, the keys `entities:*` and
  `options:*`, the values of `kind` and `impact`, the names in `changed_fields`). Read it when the change
  touches one of them. Change every caller in the same piece of work. **STOP** if a caller is outside this
  repository.

### A new trigger function

**There are three kinds, and each has its migration.** **STOP** and ask when the request does not say which
kind is wanted (`docs/02-flat-table-sync-and-triggers.md` 5.1 has the table of kinds):

| What the function does | Existing examples | Migration |
|---|---|---|
| Keeps the flat row current: passes the affected eagles to `board.sync_or_queue_eagles`. The table holds no data that only the eagle details show | `board.on_wolf_change`, `board.on_eagle_score_change` | `board_membership_trigger_functions` |
| The table holds data the eagle details show. It keeps the flat row current, or reports a change of detail data with `board.log_entity_data_changes`, or both | Both: `board.on_moose_change`. Detail data only: `board.on_badger_change` | `board_entity_trigger_functions` |
| Computes nothing: it only writes a row to `board.change_log` (a name or an option list changed) | `board.on_preset_change` | `board_notification_trigger_functions` |

For every kind:

- Write it as the existing ones of its migration: `CREATE OR REPLACE FUNCTION ... RETURNS trigger`,
  `LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp`, schema-qualified names
  everywhere inside, `RETURN NULL` at the end.
- It reads the statement's rows from `old_rows` and `new_rows` and finds the affected eagle ids. It never
  writes `board.eagle_row` itself.
- After the function, add `REVOKE ALL ON FUNCTION board.<name>() FROM PUBLIC;`.
- Add `DROP FUNCTION board.<name>();` to the `down.sql` of the same migration.
- **Finding the affected eagles** is done by the lookup functions of the migration `board_source_lookups`:
  `board.eagle_ids_by_column` (an eagle column that holds the id), `board.eagle_ids_by_json_member` and
  `board.eagle_ids_by_badger_ref`. Use one of them. A table that is linked to the eagle in a way none of
  them covers needs a new lookup function there, with its `DROP FUNCTION` in that migration's `down.sql`.
  **STOP** and ask before writing one: it decides what every write to that table costs.
- **A lookup in a source table by a column that has no index** makes every source write scan that table.
  The lookups and their indexes are listed in `board.required_source_indexes()` (`board_source_index_and_trigger_lists`).
  **STOP** and ask before adding a row there: it creates an index on a source table.

### Adding or removing triggers

The triggers are not written one by one. They are created from the rows of
`board.expected_source_triggers()` in `board_source_index_and_trigger_lists`: the migration
`board_source_triggers` creates three triggers for each row (after insert, after update, after delete), all
`ENABLE ALWAYS`. `board.create_missing_source_triggers()` creates the
ones that are not there; only the migration calls it. Its `down.sql` reads the same list. Its `up.sql`
ends by computing every flat row again (`board.rebuild_blocking_source_writes`), so applying it is also the
first build and the rebuild after a replacement.

- **Add:** one row: schema, table, name prefix, function name, argument. A second set on the same table
  needs another name prefix.
- **Remove:** delete the row.
- **If a database outside the tests has applied the migrations** (Step 0 stops you if one has): the
  list is not changed in its file. A new migration replaces it
  (`packages/board-db/docs/10-board-sql-migration-procedures.md` 5.3 and 5.4). `timesApplied` is not raised for this.
- **A new table the flat row is computed from** also goes into the lock list of
  `board.rebuild_blocking_source_writes` (`board_maintenance`).
- **Then change the counts.** Nineteen rows make 57 triggers. The numbers are written in:
  - `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts`, as three numbers,
    each in several places. Change every one:
    - 57: all the triggers.
    - 54: the count after the fox table, with the three triggers of its one row, was replaced.
    - 60: the count after the test itself added one row to the list.
  - `docs/02-flat-table-sync-and-triggers.md` 5.1: the triggers (57), the installations (19), the trigger
    functions (16), the tables that carry a trigger (15), and the functions of each kind (11, 2 and 3). A
    new function, a new table or a new row changes more than the 57.
  - `docs/08-change-impact-reference.md` section 1 (the three numbers of the test) and section 4 (the 11
    tables the rebuild locks and the 15 that carry a trigger).
  - `packages/board-db/docs/10-board-sql-migration-procedures.md` section 11.
- **A changed row of the fox table, in either list, also changes another test.**
  `packages/board-db/test/database/source-tables/source-tables-report.integration.spec.ts` drops the
  triggers `board_after_update` and `board_after_delete` of `herd.fox` by name, and drops every index of
  that table and expects exactly 3 missing indexes: the three fox rows of
  `board.required_source_indexes()`.

### An index

- **On `board.eagle_row`:** a `CREATE INDEX` in the `up.sql` of `board_finish_build` and its `DROP INDEX` in
  the `down.sql`. An index is not limited to eagles that have a moose: the board also returns eagles without
  one. The number of these indexes, ten, is written in
  `packages/board-db/docs/10-board-sql-migration-procedures.md` section 9 and in
  `docs/decisions/001-initial-build-locks-source-writes.md`: change it there.
- **On `board.change_log` or `board.eagle_sync_queue`:** in `board_indexes`, both files.
  `docs/02-flat-table-sync-and-triggers.md` section 8 says which indexes that migration holds: change its
  row.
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
   `docs/06-local-build-run-and-test.md` section 6.2 first. **STOP** if you were not told which database to use; never
   choose one yourself. Then: `npm run test:integration`.

   Steps 1 and 2 read the SQL as text. This step runs it.

If a command fails, fix the cause. Do not weaken a check. If you cannot make it pass, STOP and report the
output.

## Step 4. Tests for the change

- **Changed behaviour of a function:** add or change a case in an integration spec under
  `packages/board-db/test` or `packages/service/test`. Test names are sentences that say what the code does.
- **A changed trigger function, or a changed column it compares:** the entry of that column in
  `packages/service/test/source-triggers/source-changes.ts`, with the exact flat values and change-log rows it
  must cause. A new trigger gets an entry for each column it compares, and one each for an inserted and a deleted
  row. The spec beside it fails when a compared column has no entry.
- **A changed trigger count or a changed list:** step 2 names the two tests.

## Step 5. Report

- The migration you changed, and what the change is.
- For a function: whether the signature changed, and the line of `down.sql` you changed for it.
- Every caller you changed, and every caller you found and did not change, with the reason.
- The output of each command of step 3.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## What this skill does not cover

- A new column of the flat row: the skill `add-flat-row-column`.
- Dropping or renaming a column of the flat row: `packages/board-db/docs/10-board-sql-migration-procedures.md`
  5.6 and 5.7.
- A value that only the eagle details show: the skill `add-eagle-detail-field`.
- A change to a database that already applied the migrations.
- Removing the Board from a database: `packages/board-db/docs/10-board-sql-migration-procedures.md` section 8.
- Roles and their passwords.
