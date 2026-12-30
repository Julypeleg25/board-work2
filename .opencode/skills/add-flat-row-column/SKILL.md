---
name: add-flat-row-column
description: Add a new column to the Board's flat row (`board.eagle_row`) so that a board can filter, group, sort or select by it. Use when a value from a source table must become available to board queries. Covers the migration, the sync function, the changed-fields function, the source trigger and the service's column list. Not for adding the filter, group or sort option itself.
---

# Add a column to the flat row

> **STOP: this skill is out of date. Do not follow it.** It describes migrations as numbered `.sql` files that
> are never edited, with a new file for every change. The migrations are now folders with an `up.sql` and a
> `down.sql`, rendered from the board kit and listed in `packages/eagles-db/sql/migrations.json`
> (`docs/03-eagles-db.md` section 4). The steps below and the scripts of `change-board-sql` do not fit them.
> Ask the owner how to make the change; do not work it out from this text.

`board.eagle_row` has one row for each eagle, computed from the source tables by `board.sync_eagle_rows`. A
new column must be added in six places that have to agree, in one new migration and one TypeScript file. If
one is missed, boards show wrong data and nothing fails loudly.

Read first: `docs/02-board-database.md` sections 3, 4 and 5. This skill builds on the skill
`change-board-sql`; its rules about migration files apply here too.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Never edit an existing migration file.** Everything goes into one new file.
- **Change only what this column needs.**
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Know these six things before editing

1. **The column's name** in `board.eagle_row`: snake_case, as the existing ones.
2. **Its type**, and whether it can be null.
3. **Where its value comes from:** which source table and column, and how that table is linked to the eagle.
   **STOP** if the link is not one the sync already uses (look at the joins in `board.sync_eagle_rows`). A new
   kind of link also needs a new way to find the affected eagles in a trigger.
4. **Whether that source table already has a Board trigger.** The list is at the end of
   `0003-board-source-triggers.sql` and in any later migration that calls `board.install_source_triggers`.
   **STOP** if it has none: a new source table is a larger change (a trigger function, an installation, the
   trigger count).
5. **How the rows that already exist get their value.** **STOP** and ask the owner. This is not yours to
   choose. The two ways, to put to them:
   - *Queue every eagle in the migration.* The database service then syncs them through the sync queue, 500
     at a time, with no lock on the source tables. Until it finishes, rows not yet synced hold the column's
     default. The drain also logs a detail-data change for every eagle it syncs, so every watched eagle is
     fetched again by its clients.
   - *Sync every eagle inside the migration, under a write lock on the source tables,* as the initial build
     does. The column is complete when the migration commits, and source writes wait for all of it.
6. **The real names** in the actual database, if this repository uses stand-in names. Report a mismatch; do
   not rename.

## Step 1. Get the definitions in force

Run from the repository root and keep the output of each:

```
node .opencode/skills/change-board-sql/scripts/show-current-definition.mjs board.sync_eagle_rows
node .opencode/skills/change-board-sql/scripts/show-current-definition.mjs board.changed_fields
node .opencode/skills/change-board-sql/scripts/show-current-definition.mjs board.<trigger function>
```

The third is the trigger function of the table the value comes from (`board.on_eagle_change` for a column of
the eagle itself). **Do not build its name from the table's name.** Read it from the installation list at the
end of `0003-board-source-triggers.sql`: some tables share a function (`board.on_owl_or_boar_change`,
`board.on_eagle_policy_or_score_change`), and `herd.wolf`, `herd.hawk` and `herd.boar` have more than one.
The one you need is the function that calls `board.sync_or_queue_eagles`. These are your starting texts. Never start from an older file or from memory.

## Step 2. Create the migration file

One new file, named and begun as the skill `change-board-sql` says in its step 2: the next number,
lower-case words with dashes, the first-line comment in the form the other files have, then a comment that says what the file adds
and why.

Write the following parts into it **in this order**.

### 2.1 The column

```sql
ALTER TABLE board.eagle_row ADD COLUMN <name> <type>;
```

- Write `ADD COLUMN` with the word `COLUMN`. The metadata check reads the statement in that form.
- A column that is `NOT NULL` needs a `DEFAULT` in the same statement, or the statement fails on a table
  that has rows. Follow the existing columns: arrays are `NOT NULL DEFAULT '{}'`; most other values are nullable; a flag that
is always known is `boolean NOT NULL DEFAULT false`.

### 2.2 `board.changed_fields`, whole

Paste the whole function from step 1 and add one line for the column, in alphabetical order with the others:

```sql
CASE WHEN old_row.<name> IS DISTINCT FROM new_row.<name> THEN '<name>' END,
```

The text in quotes must be exactly the column name. The API service matches it against its own column list.
A geometry column is compared through `public.ST_AsEWKB(...)`, as `moose_location` is.

**If this line is missing,** a change of the column is never written and never reported: the sync skips the
update because it sees no difference.

### 2.3 `board.sync_eagle_rows`, whole

Paste the whole function from step 1 and add the column in **five** places inside it:

| Place | What to add |
|---|---|
| `source_rows` (only for a column of `herd.eagle`) | The source column in the select list |
| `computed_rows` | The value, `AS <name>`. For a value of a joined table, from that table's alias |
| The column list of `INSERT INTO board.eagle_row AS board_row (...)` | `<name>` |
| The `SELECT ... FROM computed_rows` that feeds the insert | The value, **in the same position** as in the column list |
| `ON CONFLICT (eagle_id) DO UPDATE SET` | `<name> = EXCLUDED.<name>` |

The insert's column list and the select below it are matched by position. Add the column at the same place in
both.

### 2.4 The trigger function of the source table, whole

Paste the whole function from step 1. In the `UPDATE` branch, add the source column to the comparison that
decides whether a row matters:

```sql
OR old_row."<sourceColumn>" IS DISTINCT FROM new_row."<sourceColumn>"
```

That is the form in `board.on_eagle_change`, `board.on_moose_change`, `board.on_otter_change`,
`board.on_hawk_change` and `board.on_hornet_change`. The others compare differently:
`board.on_fox_change` compares two `ROW(...)` lists, and the column goes into both;
`board.on_owl_or_boar_change`, `board.on_wolf_change`, `board.on_elephant_change` and
`board.on_eagle_policy_or_score_change` each have their own form. Follow the form the function already has.
**STOP** and ask if you cannot tell where the column belongs in it.

**If this is missing,** an update that changes only this source column syncs nothing, and the flat row stays
old until something else changes the eagle. For a column of `herd.eagle` the metadata check finds this. **For
any other source table nothing finds it**: only the integration test of step 5 does.

The function is `SECURITY DEFINER`; keep its header line exactly as it was.

### 2.5 The existing rows

Write what the owner chose in step 0.5.

- *Queue every eagle:*

  ```sql
  INSERT INTO board.eagle_sync_queue (eagle_id, queue_reason)
  SELECT source_row.id::text, 'large_statement' FROM herd.eagle source_row;
  ```

- *Sync under a lock:* **STOP.** Copy nothing from `0005-board-initial-build.sql` without the owner reading
  the result: that file locks source writes and sets `board.initial_build`, which is safe only under those
  locks.

### 2.6 An index, only if asked

An index on the new column is part of this file only if the request asks for one. `CREATE INDEX` makes writes
to `board.eagle_row` wait while it builds.

## Step 3. The service's column list

Add the column to `EAGLE_BOARD_ROW_COLUMN` in
`packages/service/src/eagle-board-row/eagle-board-row.constants.ts`:

```ts
<NAME_IN_CAPITALS>: '<name>',
```

The value is the exact column name. Nothing else in the service changes for the column alone. Using it in a
filter is the skill `add-board-filter`; a group or sort option is a separate change.

## Step 4. Prove the six places agree

Run from the repository root, in this order. Each must pass before the next.

1. `node .opencode/skills/change-board-sql/scripts/check-migrations.mjs --base <branch the work merges into>`
   File names and numbers, and that no existing migration was changed.
2. `npm run typecheck`
   This runs `tools/sql/verify-board-query-metadata.mjs`. It reads the column list of the table (with every
   later `ALTER TABLE`), and the definitions in force of `board.sync_eagle_rows`, `board.changed_fields` and
   `board.on_eagle_change`, and fails when any of these differ from `EAGLE_BOARD_ROW_COLUMN`:
   the table's columns, the insert's column list, the `SET` list, and the comparisons of
   `board.changed_fields`. It also fails when `board.on_eagle_change` does not watch an eagle column the sync
   reads.
3. `npx vitest run`
   The unit tests.

**What these three do not prove.** They read text. They do not run the SQL. They do not check `computed_rows`,
the position of the value in the insert's select, or the trigger of a source table other than `herd.eagle`.
Only step 5 does.

## Step 5. A test that runs the SQL

Add one case to `packages/service/test/board-install.integration.spec.ts`, next to
`syncs the flat row and logs one row naming the changed column`:

- Change the source value with an `UPDATE` on the source table.
- Expect the flat row to hold the new value.
- Expect one `board.change_log` row for the eagle whose `changed_fields` is exactly `{<name>}`.

This one test proves the trigger comparison, the computation, the write and `board.changed_fields` together.

Run the integration tests **only if the person who asked agreed, and gave you a disposable database.** The
tests refuse a database that is not marked as the disposable test database. On one that is, they drop the
schemas `board`, `herd`, `zoo` and `upstream` of the database in `HERD_PG_URL`, source tables and
data included, and build them again from a fixture. Read `docs/07-development.md` section 6.2 first.
**STOP** if you were not told which database to use; never choose one yourself. Then: `npm run
test:integration`.

A new migration file also needs `packages/eagles-db/test/migrate/migrate.integration.spec.ts` changed: see
the skill `change-board-sql`, step 5.

If they were not run, the report must say in its first line: **the new SQL was not executed anywhere.**

## Step 6. Report

- The column: name, type, source table and column, and how existing rows get their value (and who decided).
- The new migration file, and the three definitions you started from with the file each came from.
- Each of the six places, one line each, saying it was done.
- The output of each command of step 4, and whether step 5 was run.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## After this skill

- **Deploy order:** the database service first, then the API service. Until the API service is deployed, the
  new column name appears in `changed_fields` of the change log and the old API service ignores it.
- `db/checks/local-expected.json` is a recorded list of the installed objects that `npm run schema:check`
  compares with a local database. It does not know the new column. Say so in the report; do not edit it by
  hand.
- A filter on the column: the skill `add-board-filter`.
