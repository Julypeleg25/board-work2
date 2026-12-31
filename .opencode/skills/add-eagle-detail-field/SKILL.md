---
name: add-eagle-detail-field
description: Add a field to the data of one eagle that `eaglesByIds` returns (the eagle details), so that a client can show it and is told when it changes. Use when a value from a source table must appear in the row, card or map view of an eagle. Covers the details SQL, the trigger that reports a change of the value, the shared type, the GraphQL schema and the reference client.
---

# Add a field to the eagle details

`eaglesByIds` returns one JSON object for each eagle, built by one SQL statement from the source tables. The
entity stream sends a client a new **version** when that object changes, and the client then fetches it
again. A new field must be added in up to eight places: the details SQL, the trigger, the shared type, the
GraphQL schema, and in the client its query text, its test data, its view mapping and the performance
suite's copy of the query. Three of them fail silently when missed:

- **The trigger.** If the trigger of the source table does not compare the new column, the details hold the
  new value, but no version is sent when it changes. A client that already shows the eagle keeps the old
  value until something else changes that eagle.
- **The reference client's query text.** If a new top-level field is not in it, the field is never asked
  for.
- **The GraphQL schema.** If a new top-level field is in neither the schema nor the client's query, nothing
  fails and the API drops the value (step 4).

Read first: `docs/04-api-service-shared-live-queries.md` section 6, `docs/02-flat-table-sync-and-triggers.md`
5.5, and `docs/decisions/007-entity-stream-sends-versions-and-ids-come-by-mutation.md`. This skill builds on
the skill `change-board-sql`: its rules and its step 0 apply to step 2 here. Read it before you start.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Change only what this field needs.**
- **The names in this repository are correct.** Report a mismatch with the request; do not rename.
- Report every step you did and every one you could not do. Nothing silent.

## Step 0. Know these five things before editing

1. **The field's name** in the details, camelCase, and **where it sits**: a new top-level field of
   `EagleEntity`, or a key inside an existing object (`priorityFields`, `moose`, `fox`, `owl`, `boar`,
   `mooseLocation`). **STOP** if the request does not say.
2. **Its type**, and whether it can be null.
3. **The source table and column**, with the column's name exactly as PostgreSQL stores it, upper and lower
   case included. **STOP** and ask if you were not given it. The column must be in the source table of
   every reality before the release that reads it starts: this skill does not create it. For a new
   column, step 0a applies, unless the skill `add-flat-row-column` already did it for this column.
4. **Whether the details SQL already reads that table.** `EAGLE_ENTITY_DATA_SQL` in
   `packages/service/src/eagles/entities/eagle-entity.queries.ts` reads `herd.eagle` and joins `herd.moose`,
   `herd.otter`, `herd.fox`, `herd."mooseEssence"`, `herd.owl`, `herd.boar` and `herd.badger`.
   **STOP** if the column is in another table. A new join changes what one details fetch costs, and the
   table needs a trigger function that finds the affected eagles: that is a design task, not this recipe.
   **STOP** also for four of the tables it does read, before you edit anything:
   - **`herd.badger`.** The details do not hold badger columns. `badgers` is the list of the whole `pelt`
     documents of the eagle's badgers, read in a sub-select that has no alias for step 1. A value inside
     `pelt` is already there, and `board.on_badger_change` already compares the whole `pelt`: nothing is
     to be added. Any other badger column changes the form of the list, which clients read. Ask first.
   - **`herd.otter`.** Its trigger function has one list, which computes flat rows again and writes a
     filter-options change for every reader. A column that only the details show needs a second list
     there, which is a new shape for the function. Ask first.
   - **`herd.owl` and `herd.boar`.** One function serves both tables and treats their columns differently
     (step 2). Say what the column is and ask how it must be handled.
5. **Whether the flat row already holds this column.** Look for the source column in the first comparison
   list of the table's trigger function (step 2 names the function). This decides step 2.

## Step 0a. The source tables of the tests

Only when the source column is **new**. The source tables of the test database and of a local database are
created from files of this repository, not copied from a real database:

| File | What to add |
|---|---|
| `db/init/02-source-tables.sql` | The column, in the `CREATE TABLE` of its table, with the type it has in the real table. |
| `db/seed/herd-fixture.sql` | A value for some of the rows, if a test is to see one: a separate `UPDATE` after the `INSERT`, as the file has for other columns. Rows without it hold null. |
| `performance/data/generate-source-data.sql` | A value for the generated rows, if the performance suite is to fetch details that hold one. Rows without it hold null. |

**A column that is `NOT NULL` with no default** must get a value in every `INSERT` of its table: in the two
files above and, for `herd.eagle`, in `packages/service/test/standalone-schema.integration.spec.ts`. Those inserts name their
columns, so they fail without it.

**If the first file is not changed,** the details SQL reads a column that the test database does not have,
and every integration test that fetches an eagle's details fails. If step 2 adds the column to a trigger
function, every `UPDATE` of that source table fails in the tests as well; an `INSERT` or a `DELETE` does
not, because the comparison runs only for an `UPDATE`. For `herd.eagle` that is every integration test:
the fixture itself updates the table after the triggers are installed, so the fixture cannot be loaded.

**STOP** and ask for the column's exact type if you were not given it; do not judge it from the name.

## Step 1. The details SQL

In `EAGLE_ENTITY_DATA_SQL`, add the key and its value to `jsonb_build_object`, at the place step 0 named.
Put it after an existing key and not as the last one, so that the comma at its end is right:

```sql
'<fieldName>', <table_alias>."<sourceColumn>",
```

Use the alias the statement already has for the table (`eagle_row`, `moose_row`, `fox_row`, `essence_row`;
`otter_row`, `owl_row` and `boar_row` are the tables step 0 stops at). Follow the existing keys for a value that needs a form: a time is
written with `to_char(... AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.

The version needs no change. It is an md5 of this whole object, so it follows the new field by itself.
`FETCH_EAGLE_ENTITIES_SQL` and `FETCH_EAGLE_VERSIONS_SQL` are both built from this one statement; do not
give either its own copy.

## Step 2. The trigger of the source table

The trigger functions are in the `up.sql` of the migration `board_entity_trigger_functions`
(`packages/board-db/sql/migrations`). Each function tells two kinds of change apart:

- **A flat-row change:** the first comparison list. It leads to `board.sync_or_queue_eagles`. The change-log
  row it produces reaches the boards **and** the entity stream.
- **A detail-data change:** the second comparison list, under `IF TG_OP = 'UPDATE'`. It leads to
  `board.log_entity_data_changes`, which writes a change-log row for the entity stream only.

| Source table | Function | Its lists |
|---|---|---|
| `herd.eagle` | `board.on_eagle_change` | Both lists. |
| `herd.moose` | `board.on_moose_change` | Both lists. |
| `herd.fox` | `board.on_fox_change` | Both lists. |
| `herd."mooseEssence"` | `board.on_moose_essence_change` | One list. Every change in it is a detail-data change. |
| `herd.badger` | `board.on_badger_change` | One list. Every change in it is a detail-data change. |
| `herd.otter` | `board.on_otter_change` | One list. Every change in it is a flat-row change. |
| `herd.owl`, `herd.boar` | `board.on_owl_or_boar_change` | No lists: named conditions (`renamed`, `renumbered`) that are combined differently for the two tables. |

For `herd.eagle`, `herd.moose` and `herd.fox`, one of three cases:

- **The column is already in the first list** (the flat row is computed from it, and holds its value as it
  is). Change nothing in the function: a change of the value changes the flat row, and that is reported to
  the entity stream.
  **STOP** if the flat row holds a value derived from the column, not the column itself. Two different
  source values can then give the same flat value, and such a change would not be reported. How the flat
  row gets each value is in `computed_rows` of `board.write_eagle_rows`, in the `up.sql` of the migration
  `board_row_sync`: `moose_row.code AS moose_code` holds the column as it is, a cast or an expression
  does not.
- **The column is already in the second list.** Change nothing in the function, and say so in the report.
  The second lists hold: of the eagle `pelt`, `attackableIds`, `reducedEntity`, `connectedPlans`,
  `linkStatus`; of the moose `pelt`, `isRestricted`, `essenceId`; of the fox `denId`, `number`.
- **The column is in neither list.** Add it to the second list of the same function:

  ```sql
          OR old_row."<sourceColumn>" IS DISTINCT FROM new_row."<sourceColumn>"
  ```

For `herd."mooseEssence"`: if the column is already in the function's one list (`name`), change
nothing and say so in the report. Otherwise add the same line to that list.

**Where the line goes.** The lists do not all end the same way, and a line in the wrong place changes what
the function does or does not parse:

| Function | Where the new line goes |
|---|---|
| `board.on_eagle_change`, `board.on_moose_change` | After the last `OR` line of the second list, before the `;` that stands on a line of its own. |
| `board.on_fox_change` | **Inside** the parentheses of `AND ( ... )`, after the last `OR` line and before the closing `);`. A line after the parenthesis would no longer be limited to rows whose den is known. |
| `board.on_moose_essence_change` | The last comparison ends with `;` on the same line. Move that `;` to the end of your new line. |

**A geometry column** is not compared with the plain line. Follow `location` in `board.on_moose_change`:

```sql
          OR public.ST_AsEWKB(old_row."<sourceColumn>") IS DISTINCT FROM public.ST_AsEWKB(new_row."<sourceColumn>")
```

`herd.badger`, `herd.otter`, `herd.owl` and `herd.boar` were stopped at in step 0.

Do not put a column that only the details show into the first list. It would compute the flat row again for
nothing on every change of the value.

This is a change to a migration file, so step 0 of the skill `change-board-sql` decides whether the existing
file is changed or a new migration is needed. **STOP** where that skill says to.

## Step 3. The shared type

In `packages/models/src/eagles/eagle-entity.types.ts`, add the field to `EagleEntity`, or to the interface of
the object it sits in (`EaglePriorityFields`, `EagleMoose`, `NamedNumber`, `EagleMooseLocation`):

```ts
readonly <fieldName>: <type> | null;
```

Note that `NamedNumber` is the type of `fox`, `owl` and `boar` together. **STOP** if the field belongs to
only one of the three: it needs a type of its own, which is a decision for the person who asked.

## Step 4. The GraphQL schema

Only for a **new top-level field**. In `packages/service/src/api/graphql/schema.graphql`, add it to
`type EagleEntity`:

```graphql
  <fieldName>: <GraphQL type>
```

A key inside an existing object needs no change here: those objects are of the type `JSON`.

**If the field is missing here,** the SQL returns the value and the API drops it, because GraphQL sends only the
fields of the schema. The client's spec of step 5 fails then, once the client's query names the field. So do
this step and step 5 together.

## Step 5. The reference client

`packages/client` is kept correct against the API.

1. **Only for a new top-level field:** add the field's name to the selection of `EAGLES_QUERY` in
   `packages/client/src/transport/herd-api.ts`. The spec
   `packages/client/test/transport/herd-api.character-type.spec.ts` checks that query against the
   service's schema, so `npx vitest run` then fails if step 4 was missed.
2. `createEagleEntity` in `packages/client/test/helpers/test-data.ts` builds a whole `EagleEntity`. Add the
   field there, or the type check of the tests fails.
3. `toEagleViewData` in `packages/client/src/eagle-views/eagle-view-data.utils.ts` chooses what each view
   (row, card, map) gets. Add the field to a view **only if the request names the view.** Three objects
   reach a view whole, so a key added to one of them reaches that view with no change, whatever the
   request says. Say so in the report:

   | A new key in | Reaches |
   |---|---|
   | `priorityFields` | The row view. |
   | `mooseLocation` | The map view. |
   | `moose`, or the eagle's `pelt` | The card view (`moosePelt`, `pelt`). |

4. The spec of that function is `packages/client/test/eagle-views/eagle-views.state.spec.ts`. Its card and
   map cases compare the whole view data with a written object. Add the field to the expected object of
   every view that now holds it. **A new key in `mooseLocation` fails the map case** (`gives the map the
   location and the statuses that decide the marker`) as soon as item 2 of this step added it to
   `createEagleEntity`, although you changed no view.
5. **Only for a new top-level field:** the performance suite has its own copy of the query text, in
   `performance/k6/lib/documents.js`. Add the field there too. Keep it equal to what the client
   sends.

A control or a label for the field in `packages/web` is a separate request.

## Step 6. Prove the places agree

1. `npm run typecheck`
   For a column of `herd.eagle` this also runs a check that fails when `board.on_eagle_change` does not
   compare a column the details SQL reads.
2. `npm run build:board-db`, then `npx vitest run`

These read text and types. The test of step 7 runs the SQL, and proves that the trigger compares the column.

## Step 7. A test that runs the SQL

1. **The trigger reports the change.** Add one entry to `COLUMN_CHANGES` in
   `packages/service/test/source-triggers/source-changes.ts`, beside the entries of the same source table:

   ```ts
   updateEagleDetail('<sourceColumn>', '<new value>'),
   ```

   `updateEagleDetail` and `updateMooseDetail` change one row of the fixture and expect a change-log row with
   impact 2 for each eagle that shows it. For another table use
   `expectEagles(updateColumn(...), { entityEagleIds: [...] })`, as its neighbours do. The rows are in
   `db/seed/herd-fixture.sql`; the new value must differ from the one there. The spec beside it fails when a
   column a trigger compares has no entry. When the column is also a flat column, the skill
   `add-flat-row-column` adds the entry, and no second one is needed.
2. **The details hold the value.** Add one case to
   `packages/service/test/standalone-schema.integration.spec.ts`: fetch the eagle's details, change the source
   value with an `UPDATE`, fetch again, and expect the new value and another version. Put the data back in
   `finally` with `loadHerdFixture(db)`, as the other cases that change source rows do.

Run the integration tests **only if the person who asked agreed, and gave you a disposable database.** On a
database marked as the disposable test database they drop the schemas `board`, `herd`, `zoo` and
`upstream`, source tables and data included, and build them again from a fixture. Read
`docs/06-local-build-run-and-test.md` section 6.2 first. **STOP** if you were not told which database to use;
never choose one yourself. Then: `npm run test:integration`.

## Step 8. Report

- The field: name, where it sits, type, source table and column, and where the source name came from.
- Step 2: which function, which of the two cases, and the line you added or the reason none was needed.
- Each other place, one line each: the details SQL, the type, the schema, the client's query text, the
  client's test data, the view mapping and its spec, the performance suite's copy of the query. For a
  place that needed no change, say why.
- The output of each command of steps 6 and 7.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## After this skill

- **Deploy order:** the database service first, then the API service. In that order the trigger reports
  changes of a value that no client is given yet, which costs a few change-log rows. In the other order
  clients are given the value and are not told when it changes.
- **The real client** must ask for a new top-level field in its own query; say so in the report.

## What this skill does not cover

- **The column in the source table.** The Board does not own those tables.
- **A board that filters, groups or sorts by the value.** That needs the column in the flat row first: the
  skill `add-flat-row-column`, then `add-board-filter` or `add-group-or-sort-option`. Do those before this
  skill; step 2 here then finds the column in the first list.
- **A value from a table the details SQL does not join.** See step 0.
- **Removing or renaming a field.** A client may still read it. **STOP** and ask.

## Code rules

The rules broken most often:

- No inline types: an object shape or a union of literals gets a named type in the neighbouring `.types.ts`
  file.
- Names are clear, simple and specific. Booleans are `isX` or `hasX`.
- No guard, error code or fallback for a case that cannot happen.
- No comments in TypeScript sources.
- Prettier: single quotes, trailing commas, width 110. Keep each file's line endings as they are: format only
  the files you changed, with `npx prettier --write --end-of-line auto <files>`. Do not run `npm run format`.
