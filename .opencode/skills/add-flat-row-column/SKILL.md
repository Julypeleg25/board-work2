---
name: add-flat-row-column
description: Add a new column to the Board's flat row (`board.eagle_row`) so that a board can filter, group, sort or select by it. Use when a value from a source table must become available to board queries. Covers the table, the row sync, the changed-fields function, the trigger of the source table and the API service's column list.
---

# Add a column to the flat row

`board.eagle_row` has one row for each eagle, computed from the source tables by `board.write_eagle_rows`. A
new column must be added in six places that have to agree: five in the templates of the board kit and one
in a TypeScript file. If one is missed, boards show wrong data and nothing fails loudly.

Read first: `docs/02-board-database.md` sections 3, 4 and 5. This skill builds on the skill
`change-board-sql`: its rules, its step 0, its step 2 (how a template names source columns) and its step 4
(render) apply here too. Read it before you start.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Change the templates, never a file under `packages/board-db/sql/migrations`.**
- **Change only what this column needs.**
- **The names in this repository are correct.** Report a mismatch with the request; do not rename.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Know these five things before editing

Step 0 of the skill `change-board-sql` comes first: this skill, too, is for the time before a database
outside the tests has applied the migrations. Then:

1. **The column's name** in `board.eagle_row`: snake_case, as the existing ones.
2. **Its type**, and whether it can be null.
3. **Where its value comes from:** which source table and column, and how that table is linked to the eagle.
   **STOP** if the link is not one the sync already uses (look at the joins of `computed_rows` in
   `board.write_eagle_rows`). A new kind of link also needs a new way to find the affected eagles in a
   trigger.
4. **Whether that source table already has a Board trigger.** The list is `board.expected_source_triggers()`
   in the template `board_source_triggers/up.sql`. **STOP** if the table is not in it: a new source table is
   a larger change (a trigger function, a row of that list, the trigger count, maybe a source index).
5. **The actual name of the source column**, exactly as PostgreSQL stores it. **STOP** and ask if you were
   not given it.

Rows that already exist need no step of their own: a database that has not applied the migrations gets the
column and its values from the first build.

## Step 1. Teach the kit the source column

Only if the kit does not read this source column yet. Do the three additions of the skill
`change-board-sql`, step 2: `SOURCE_COLUMNS` in `render.mjs`, every names file, and `NAMES.md`.

## Step 2. The table

In `templates/board_tables/up.sql`, add one line to `CREATE TABLE board.eagle_row (`, next to the columns of
the same group:

```sql
  <name> <type>,
```

Follow the existing columns: arrays are `text[] NOT NULL DEFAULT '{}'`; most other values are nullable; a
flag that is always known is `boolean NOT NULL`. The `down.sql` drops the whole table and needs no change.

## Step 3. `board.changed_fields`

In `templates/board_row_sync/up.sql`, add one line for the column, next to the others:

```sql
    CASE WHEN old_row.<name> IS DISTINCT FROM new_row.<name> THEN '<name>' END,
```

The text in quotes must be exactly the column name. The API service matches it against its own column list.
A geometry column is compared through `public.ST_AsEWKB(...)`, as `moose_location` is.

**If this line is missing,** a change of the column is never written and never reported: the sync skips the
update because it sees no difference.

## Step 4. `board.write_eagle_rows`

In the same template, add the column in **five** places of the function:

| Place | What to add |
|---|---|
| `source_rows` (only for a column of the eagle's own table) | The source column in the select list, as a placeholder |
| `computed_rows` | The value, `AS <name>`. For a value of a joined table, from that table's alias |
| The column list of `INSERT INTO board.eagle_row AS board_row (...)` | `<name>` |
| The `SELECT ... FROM computed_rows` that feeds the insert | `<name>`, **in the same position** as in the column list |
| `ON CONFLICT (eagle_id) DO UPDATE SET` | `<name> = EXCLUDED.<name>` |

The insert's column list and the select below it are matched by position. Add the column at the same place in
both.

`board.rebuild` and the initial build call this function, so they need no change.

## Step 5. The trigger function of the source table

Find the function in `board.expected_source_triggers()`: the row of the source table whose name prefix is
`board`. **Do not build the function's name from the table's name**: some tables share a function
(`board.on_owl_or_boar_change`), and some tables have more than one row. The function is in one of the
templates `board_entity_trigger_functions` and `board_membership_trigger_functions`.

In its `UPDATE` branch, add the source column to the comparison that decides whether a row matters. Most
functions have one line for each column:

```sql
          OR old_row.{{i:<table>.<key>}} IS DISTINCT FROM new_row.{{i:<table>.<key>}}
```

Follow the form the function already has. A geometry column is compared through `public.ST_AsEWKB(...)`.
**STOP** and ask if you cannot tell where the column belongs in it.

**If this is missing,** an update that changes only this source column syncs nothing, and the flat row stays
old until something else changes the eagle. For a column of the eagle's own table the metadata check finds
this. **For any other source table nothing finds it**: only the test of step 9 does.

The function is `SECURITY DEFINER`; keep its header line exactly as it was.

## Step 6. An index, only if asked

An index on the new column is part of this change only if the request asks for one. It goes into
`templates/board_finish_build`: the `CREATE INDEX` in `up.sql` and the `DROP INDEX` in `down.sql`.

## Step 7. The service's column list

Add the column to `EAGLE_BOARD_ROW_COLUMN` in
`packages/service/src/eagle-board-row/eagle-board-row.constants.ts`:

```ts
<NAME_IN_CAPITALS>: '<name>',
```

The value is the exact column name. Nothing else in the service changes for the column alone. Using it in a
filter is the skill `add-board-filter`; a group or sort option is the skill `add-group-or-sort-option`.

## Step 8. Render, and prove the six places agree

1. Render and copy, as the skill `change-board-sql` says in its step 4. The diff of
   `packages/board-db/sql/migrations` must show the table, `board_row_sync`, the one trigger function, and
   the index if you added one. **STOP** and report if another file changed.
2. `npm run typecheck`
   This runs `tools/sql/verify-board-query-metadata.mjs`. It reads the rendered SQL and fails when any of
   these differ from `EAGLE_BOARD_ROW_COLUMN`: the table's columns, the insert's column list, the `SET` list,
   and the comparisons of `board.changed_fields`. It also fails when `board.on_eagle_change` does not watch
   an eagle column the sync reads.
3. `npm run build:board-db`, then `npx vitest run`

**What these do not prove.** They read text. They do not run the SQL. They do not check `computed_rows`, the
position of the value in the insert's select, or the trigger of a source table other than the eagle's.
Only step 9 does.

## Step 9. A test that runs the SQL

Add one case to `packages/service/test/standalone-schema.integration.spec.ts`:

- Change the source value with an `UPDATE` on the source table.
- Expect the flat row to hold the new value.
- Expect one `board.change_log` row for the eagle whose `changed_fields` is exactly `{<name>}`.

This one test proves the trigger comparison, the computation, the write and `board.changed_fields` together.
No case in that file does this for another column today, so there is none to copy: write it with the
helpers the file already uses.

Run the integration tests **only if the person who asked agreed, and gave you a disposable database.** On a
database marked as the disposable test database they drop the schemas `board`, `herd`, `zoo` and
`upstream`, source tables and data included, and build them again from a fixture. Read
`docs/07-development.md` section 6.2 first. **STOP** if you were not told which database to use; never
choose one yourself. Then: `npm run test:integration`.

If they were not run, the report must say in its first line: **the new SQL was not executed anywhere.**

## Step 10. Report

- The column: name, type, source table and column, and where the actual source name came from.
- Each of the six places, one line each, saying it was done: the table, `board.changed_fields`,
  `board.write_eagle_rows` (its five places), the trigger function, the render, `EAGLE_BOARD_ROW_COLUMN`.
- Every addition to `render.mjs`, the names files and `NAMES.md`.
- The output of each command of step 8, and whether step 9 was run.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## After this skill

- **Deploy order:** the database service first, then the API service. Until the API service is deployed, the
  new column name appears in `changed_fields` of the change log and the old API service ignores it.
- A filter on the column: the skill `add-board-filter`.
