---
name: add-flat-row-column
description: Add a new column to the Board's flat row (`board.eagle_row`) so that a board can filter, group, sort or select by it. Use when a value from a source table must become available to board queries. Covers the table, the row sync, the changed-fields function, the trigger of the source table and the API service's column list.
---

# Add a column to the flat row

`board.eagle_row` has one row for each eagle, computed from the source tables by `board.write_eagle_rows`. A
new column must be added in five places that have to agree: four in the migrations
(`packages/board-db/sql/migrations`) and one in a TypeScript file. If one is missed, boards show wrong data and nothing fails loudly.

Read first: `docs/02-flat-table-sync-and-triggers.md` sections 3, 4 and 5. This skill builds on the skill
`change-board-sql`: its rules and its step 0 apply here too. Read it before you start.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Change only what this column needs.**
- **The names in this repository are correct.** Report a mismatch with the request; do not rename.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Know these seven things before editing

Step 0 of the skill `change-board-sql` comes first: this skill, too, is for the time before a database
outside the tests has applied the migrations. Then:

1. **The column's name** in `board.eagle_row`: snake_case, as the existing ones. If the request does not
   name it, it is the source column's name in snake_case, with the table's name first for a column of a
   joined table (as `moose_code`). Say in the report that you derived it. Its key in
   `EAGLE_BOARD_ROW_COLUMN` (step 6) is the same name in capitals.
2. **Its type**, and whether it can be null.
3. **Where its value comes from:** which source table and column, and how that table is linked to the eagle.
   **STOP** if the link is not one the sync already uses (look at the joins of `computed_rows` in
   `board.write_eagle_rows`). A new kind of link also needs a new lookup function in the migration
   `board_source_lookups`, which finds the affected eagles for the trigger: the skill `change-board-sql`,
   "A new trigger function".
4. **Whether that source table already has a Board trigger.** The list is `board.expected_source_triggers()`
   in the `up.sql` of the migration `board_source_index_and_trigger_lists`. **STOP** if the table is not in it: a new source table is
   a larger change (a trigger function, a row of that list, the trigger count, maybe a source index).
5. **The name of the source column**, exactly as PostgreSQL stores it, with its upper and lower case.
   **STOP** and ask if you were not given it.
6. **Whether the source column exists already.** A new one must be in the source table of every reality
   before the release that reads it starts: the Board does not create it. For a new one, step 0a applies.

7. **Whether a board is to select by the column**, as it selects by the fox, the owl, the boar and the
   otter of an eagle. **STOP** if so: the column must then also be added to `board.selection_keys`, and in
   `board.write_eagle_rows` to `previous_rows` and to the `RETURNING` list of the insert, and the API
   service needs a key prefix for it (`EAGLE_SELECTION_KEY_PREFIX`). This skill does not cover that. A
   column a board only filters, groups or sorts by needs none of it.

Rows that already exist need no step of their own: a database that has not applied the migrations gets the
column and its values from the first build.

## Step 0a. The source tables of the tests

Only when the source column is **new**. The source tables of the test database and of a local database are
created from files of this repository, not copied from a real database:

| File | What to add |
|---|---|
| `db/init/02-source-tables.sql` | The column, in the `CREATE TABLE` of its table, with the type it has in the real table. |
| `db/seed/herd-fixture.sql` | A value for some of the rows, if a test is to see one: a separate `UPDATE` after the `INSERT`, as the file has for other columns. Rows without it hold null. |
| `performance/data/generate-source-data.sql` | A value for the generated rows, if the performance suite is to group or filter by it. |

**If the first file is not changed,** the Board's SQL reads a column that the test database does not have:
the Board cannot be installed there, and every integration test fails before it starts.

**STOP** and ask for the column's exact type if you were not given it; do not judge it from the name.

## Step 1. The table

In the `up.sql` of the migration `board_tables`, add one line to `CREATE TABLE board.eagle_row (`, after the last column
that comes from the same source table:

```sql
  <name> <type>,
```

Follow the existing columns: a `varchar` source column is `text` in the flat row; arrays are `NOT NULL DEFAULT '{}'` (`text[]`, and `int[]` for `campaign_ids`);
most other values are nullable; a flag that is always known is `boolean NOT NULL`, some with `DEFAULT false`. The `down.sql` drops the whole table and needs no change.

## Step 2. `board.changed_fields`

In the `up.sql` of the migration `board_row_sync`, add one line for the column, in alphabetical order, as the list is:

```sql
    CASE WHEN old_row.<name> IS DISTINCT FROM new_row.<name> THEN '<name>' END,
```

The text in quotes must be exactly the column name. The API service matches it against its own column list.
A geometry column is compared through `public.ST_AsEWKB(...)`, as `moose_location` is.

**If this line is missing,** a change of the column is never written and never reported: the sync skips the
update because it sees no difference.

## Step 3. `board.write_eagle_rows`

In the same file, add the column in **five** places of the function:

| Place | What to add |
|---|---|
| `source_rows` (only for a column of the eagle's own table) | The source column in the select list, with the alias and in double quotes when its name has upper case: `source_row."<sourceColumn>"` |
| `computed_rows` | The value, `AS <name>`. For a value of a joined table, from that table's alias |
| The column list of `INSERT INTO board.eagle_row AS board_row (...)` | `<name>` |
| The `SELECT ... FROM computed_rows` that feeds the insert | `<name>`, **in the same position** as in the column list |
| `ON CONFLICT (eagle_id) DO UPDATE SET` | `<name> = EXCLUDED.<name>` |

The insert's column list and the select below it are matched by position. Add the column at the same place in
both.

`board.rebuild` and `board.rebuild_blocking_source_writes` (the build in `board_source_triggers`) call this
function, so they need no change.

## Step 4. The trigger function of the source table

Find the function in `board.expected_source_triggers()`: the row of the source table whose name prefix is
`board`. **Do not build the function's name from the table's name**: some tables share a function
(`board.on_owl_or_boar_change`), and some tables have more than one row. The function is in one of the
migrations `board_entity_trigger_functions` and `board_membership_trigger_functions`.

In its `UPDATE` branch, add the source column to the comparison that decides whether a row matters. Most
functions have one line for each column.

**The functions of `herd.eagle`, `herd.moose` and `herd.fox` have two such lists. The column goes into the
first:** the one in the `ELSE` of `CASE TG_OP`, whose result is passed to `board.sync_or_queue_eagles`. The
second, under `IF TG_OP = 'UPDATE'`, leads to `board.log_entity_data_changes` and never computes a flat row.
A column in the second list only is never synced, and for the eagle's table the metadata check still
passes, because it accepts a column in either list. If the column is already in the second list, move it
to the first.

**`board.on_owl_or_boar_change` separates the two in another form.** It has no line for each column: it
names each condition (`renamed`, `renumbered`) and decides from them which eagles are synced
(`flat_parent_ids`) and which only get a detail-data change (`entity_parent_ids`). The line below does not
fit it. **STOP** and ask before changing that function.

```sql
          OR old_row."<sourceColumn>" IS DISTINCT FROM new_row."<sourceColumn>"
```

Follow the form the function already has. A geometry column is compared through `public.ST_AsEWKB(...)`.
**STOP** and ask if you cannot tell where the column belongs in it.

**If this is missing,** an update that changes only this source column syncs nothing, and the flat row stays
old until something else changes the eagle. For a column of the eagle's own table the metadata check finds
this; for any other source table the test of step 8 does.

The function is `SECURITY DEFINER`; keep its header line exactly as it was.

## Step 5. An index, only if asked

An index on the new column is part of this change only if the request asks for one. It goes into the
migration `board_finish_build`: the `CREATE INDEX` in `up.sql` and the `DROP INDEX` in `down.sql`.

## Step 6. The service's column list

Add the column to `EAGLE_BOARD_ROW_COLUMN` in
`packages/service/src/eagle-board-row/eagle-board-row.constants.ts`:

```ts
<NAME_IN_CAPITALS>: '<name>',
```

The value is the exact column name. Nothing else in the service changes for the column alone. Using it in a
filter is the skill `add-board-filter`; a group or sort option is the skill `add-group-or-sort-option`.

## Step 7. Prove the five places agree

1. `npm run typecheck`
   This runs `tools/sql/verify-board-query-metadata.mjs`. It reads the SQL of the migrations and fails when any of
   these differ from `EAGLE_BOARD_ROW_COLUMN`: the table's columns, the insert's column list, the `SET` list,
   and the comparisons of `board.changed_fields`. It also fails when `board.on_eagle_change` does not watch
   an eagle column the sync reads.
2. `npm run build:board-db`, then `npx vitest run`

These read text. The test of step 8 runs the SQL, and proves `source_rows`, `computed_rows`, the position of the
value in the insert's select, and the trigger of a source table other than the eagle's.

## Step 8. A test that runs the SQL

Add one entry to `COLUMN_CHANGES` in `packages/service/test/source-triggers/source-changes.ts`, beside the
entries of the same source table. It names the source column, the row to change, the new value, and the flat
columns that must hold a new value, for each eagle:

```ts
updateEagle('<sourceColumn>', '<new value>', { <column_name>: '<new value>' }),
```

`updateEagle`, `updateMoose` and `updateFox` change one row of the fixture; for another table use
`expectEagles(updateColumn(...), { flatRows: { ... } })`, as its neighbours do. The rows are in
`db/seed/herd-fixture.sql`. The new value must differ from the one there.

The spec beside it, `source-triggers.integration.spec.ts`, runs the update, reads the change log and the flat
row, and expects exactly those columns in `changed_fields`. So one entry proves the trigger comparison, the
computation, the write and `board.changed_fields` together. The spec fails when a flat column, or a column a
trigger compares, has no entry.

If the column is computed from a row that can be inserted or deleted, look at `ROW_CHANGES` in the same file:
an entry whose eagle now gets another value in the new column needs that column too.

Run the integration tests **only if the person who asked agreed, and gave you a disposable database.** On a
database marked as the disposable test database they drop the schemas `board`, `herd`, `zoo` and
`upstream`, source tables and data included, and build them again from a fixture. Read
`docs/06-local-build-run-and-test.md` section 6.2 first. **STOP** if you were not told which database to use; never
choose one yourself. Then: `npm run test:integration`.

## Step 9. Report

- The column: name, type, source table and column, and where the source name came from.
- Each of the five places, one line each, saying it was done: the table, `board.changed_fields`,
  `board.write_eagle_rows` (its five places), the trigger function, `EAGLE_BOARD_ROW_COLUMN`.
- The output of each command of steps 7 and 8.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## After this skill

- **Deploy order:** the database service first, then the API service. Until the API service is deployed, the
  new column name appears in `changed_fields` of the change log and the old API service ignores it.
- A filter on the column: the skill `add-board-filter`.
- The value in the eagle details: the skill `add-eagle-detail-field`.
