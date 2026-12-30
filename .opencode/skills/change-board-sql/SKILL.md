---
name: change-board-sql
description: Change anything the Board installs in the database (a function, procedure, trigger function, trigger, index, grant or table of the `board` schema) by changing its template in the board kit and rendering the migrations again. Use when asked to fix, change, add or remove board SQL. Not for adding a flat-row column, which has its own skill.
---

# Change board SQL

Everything the Board installs in the database is written once, as a template, in the board kit
(`migrations-opencode/board-kit/templates/<migration>/up.sql` and `down.sql`). The kit renders the templates
into the folders of `packages/board-db/sql/migrations`, and the database service applies those folders at
start. A change is made in the template and rendered. A rendered folder is never edited.

Background, if you need it: `docs/02-board-database.md`, and `docs/03-board-db.md` section 4.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Never edit a file under `packages/board-db/sql/migrations`.** It is output. The next render overwrites it.
- **Change only what was asked.** No clean-ups of nearby SQL.
- **The names in this repository are correct.** If a table or column name in the request differs from the
  names file, report it. Do not rename anything.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Stop here if one of these is true

- **You do not know whether a database outside the tests has applied the migrations.** **STOP** and ask the
  owner. This skill is for the time before the first one has.
- **A database outside the tests has applied them.** **STOP.** The service applies a migration once for each
  database, by its name. A changed template then changes nothing in that database, and nothing reports it.
  The change needs a new migration (a new template folder, its name added to `MIGRATIONS` in `render.mjs`,
  and a new line in `packages/board-db/sql/migrations.json`). The steps for that are not written yet, and
  the owner decides them.
- **The change is a new column of `board.eagle_row`.** Use the skill `add-flat-row-column`.
- **The change puts triggers or indexes back after the source tables were replaced.** **STOP.** That
  operation is not designed yet (`OPEN_PRODUCTION_QUESTIONS.md`, question 54).
- **You were not told which names file this repository renders with.** **STOP** and ask. In this repository it
  is `names.herd.json`.

## Step 1. Find the template

Search the kit's templates for the object's name:

```
git grep -n "board.<name>" -- migrations-opencode/board-kit/templates
```

Each object is created in exactly one template. That template is your starting text. Do not write a function
from memory.

| Migration | What it holds |
|---|---|
| `board_schema` | The schema |
| `board_tables` | `board.eagle_row`, `board.change_log`, `board.eagle_sync_queue`, and the comments on their columns |
| `board_indexes` | The indexes of the change log and the sync queue |
| `board_source_indexes` | `board.required_source_indexes()` and the indexes on the source tables |
| `board_row_sync` | `board.selection_keys`, `board.changed_fields`, `board.write_eagle_rows`, `board.sync_eagle_rows` |
| `board_sync_queue` | `board.sync_or_queue_eagles`, `board.sync_queued_eagles` and the functions they call |
| `board_source_lookups` | The functions that find the eagles of a changed source row |
| `board_entity_trigger_functions`, `board_membership_trigger_functions`, `board_notification_trigger_functions` | The trigger functions |
| `board_source_triggers` | `board.expected_source_triggers()` and the triggers |
| `board_maintenance` | `board.rebuild`, `board.delete_expired_change_log_rows` |
| `board_initial_build` | The first fill of `board.eagle_row` |
| `board_finish_build` | The indexes of `board.eagle_row` |

## Step 2. Know how a template names source tables and columns

A template never holds the real name of a source table or column. It holds a placeholder, and the render
puts in the name from the names file.

| Written in the template | Becomes |
|---|---|
| `{{eagle}}`, `{{eagle@schema}}`, `{{eagle.clan}}` | The bare name of the table, its schema, the column |
| `{{i:eagle}}`, `{{i:eagle.clan}}` | The same name as an identifier, in double quotes when it needs them |
| `"{{eagle.featherCode}}"` | The column name inside the quotes the template wrote |
| `--#if mooseEssence` … `--#else` … `--#end` | The part that is kept only when that table exists |

Names of the Board itself (`board.eagle_row`, `fox_id`, `board.on_fox_change`) are written as they are.

**A source column or table the kit does not know yet** needs three additions, or the render stops with
`unknown placeholder`:

1. `SOURCE_COLUMNS` in `migrations-opencode/board-kit/render.mjs`: the key and its type family.
2. Every names file of the kit (`names.herd.json`, `names.json`): the key and the actual name. **STOP** and
   ask if you do not know the actual name. Do not derive it from the key.
3. `migrations-opencode/board-kit/NAMES.md`: the key in the list of its table.

## Step 3. Change the template

Change `up.sql`, and change `down.sql` so that it still removes exactly what `up.sql` creates.

### A function or procedure

Change the statement where it is. Then:

- **You changed the argument list:** `down.sql` names the function with its argument types
  (`DROP FUNCTION board.write_eagle_rows(text[], boolean);`). Change that line to match.
- **Look for callers.** Search for the object's name in the other templates, `packages/board-db/src`,
  `packages/service/src`, both packages' `test` folders, `scripts`, `tools` and `docs`. These read board SQL
  by name or signature today:

  | Reader | What it expects |
  |---|---|
  | `packages/board-db/src/database/jobs/create-board-jobs.ts` | `board.sync_queued_eagles(integer)` and `board.delete_expired_change_log_rows(integer, interval)`, each returning one number |
  | `packages/service/src/database/change-log/` | The columns of `board.change_log`, the values of `kind` and the bits of `impact` |
  | `tools/sql/verify-board-query-metadata.mjs` | The text of `board.changed_fields`, `board.write_eagle_rows` and `board.on_eagle_change` |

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
after update, after delete), all `ENABLE ALWAYS`. The `down.sql` reads the same list.

- **Add:** one row: schema, table, name prefix, function name, argument. A second set on the same table
  needs another name prefix.
- **Remove:** delete the row.
- **Then change the count.** Nineteen rows make 57 triggers today. The number is written in:
  - `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts`
  - `docs/02-board-database.md`, `docs/08-not-built.md`, `docs/09-operations.md` and
    `docs/10-change-impact.md`

### An index

- **On `board.eagle_row`:** a `CREATE INDEX` in `board_finish_build/up.sql` and its `DROP INDEX` in the
  `down.sql`. An index is not limited to eagles that have a moose: the board also returns eagles without one.
- **On `board.change_log` or `board.eagle_sync_queue`:** in `board_indexes`, both files.
- **On a source table:** **STOP** and ask. It is a row of `board.required_source_indexes()`, and the index is
  built on a table the replicator writes.

### A table change other than a column of the flat row

In `board_tables`, both files. A changed column of `board.change_log` is read by the API service: see the
callers above.

## Step 4. Render, and put the result in the service

Run from `migrations-opencode/board-kit`, with the names file of this repository and a folder outside the
repository as the output:

```
node render.mjs names.herd.json <output folder>
```

The render stops with `RENDER FAILED` and writes nothing if a placeholder or a name is wrong. Fix the cause.

Then copy the folders of `<output folder>/migrations/` over those of `packages/board-db/sql/migrations/`.
Copy nothing else from the output folder.

Look at `git diff -- packages/board-db/sql/migrations`. It must show your change and nothing else. **STOP**
and report if another file changed.

## Step 5. Prove it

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

## Step 6. Tests for the change

- **Changed behaviour of a function:** add or change a case in an integration spec under
  `packages/board-db/test` or `packages/service/test`. Test names are sentences that say what the code does.
- **A changed trigger count:** step 3 names the test.

## Step 7. Report

- The template you changed, and what the change is.
- For a function: whether the signature changed, and the line of `down.sql` you changed for it.
- Every caller you changed, and every caller you found and did not change, with the reason.
- Every addition to `render.mjs`, the names files and `NAMES.md`, and where each actual name came from.
- The output of each command of step 5, and which of them were not run.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## What this skill does not cover

- A new column of the flat row: the skill `add-flat-row-column`.
- A change to a database that already applied the migrations.
- Removing the Board from a database.
- Roles and their passwords.
