# What differs from the Herd Board reference, and why

For the owner. Not for the installing agent.

The templates are the reviewed twelve-migration reference (`herd-board-reviewable-migrations (1).zip` in the parent
folder, with `DECISIONS.md`), with the changes below. Up to section 1.5, rendering the templates with `names.herd.json` gave the
changed reference byte for byte; section 1.6 adds columns the reference does not have. Rendering with any other
names file changes names only. Everything not listed
here is the reference, unchanged.

## 1. Changes needed because a rename would otherwise break behaviour

### 1.1 Change-log keys no longer come from the source table's name

**Where:** `on_wolf_or_hawk_name_change`, `on_filter_option_source_change`, `on_otter_change`
(migration `board_notification_trigger_functions` and `board_entity_trigger_functions`) and the expected-trigger list (`board_source_triggers`).

**Problem:** these functions built keys and the `source_table` value from `TG_TABLE_NAME`: `'wolf:' || id`,
`source_table = 'hawk'`, `IF TG_TABLE_NAME = 'wolf'`. The service matches those strings against its selection-key
prefixes (`LABEL_SOURCE_TABLE = { WOLF: 'wolf', HAWK: 'hawk' }`). In the reference the table is called `wolf`, so
it works by coincidence. With the actual table names the keys become `<actualTable>:<id>` and match nothing. The
first port shows exactly this: its reports list label keys as `operationalPlan:<id>` next to selection keys
`plan:<id>`.

**Change:** the label is passed as the trigger argument (`'wolf'`, `'hawk'`, `'boar'`), the same way
`on_owl_or_boar_change` already receives its argument. The functions read `TG_ARGV[0]` and reject any other value.
`on_otter_change` writes the constant `'otter'`. `board.trigger_problems` already checks trigger arguments, so a
trigger installed with the wrong label is reported.

### 1.2 The policy and score triggers are two functions

**Where:** `on_eagle_policy_or_score_change` is replaced by `on_eagle_policy_change` and `on_eagle_score_change`.

**Problem:** one function read `"eagleId"` from both tables, and read `campaignId` through `to_jsonb(row)` because
only one of the two tables has it. In the actual schema the two tables name their eagle reference differently, so
one function cannot serve both.

**Change:** two functions with the same logic. The score one compares `"campaignId"` directly. The trigger count
stays 19 sets, 57 triggers.

### 1.3 Two explicit casts in the row computation

**Where:** `write_eagle_rows` (migration `board_row_sync`).

**Problem:** the first port's reports show two actual columns whose type differs from the reference: the latest
event time is `varchar`, and the moose "blocked" flag is `boolean`. The flat columns are `timestamptz` and `text`.
PostgreSQL does not convert text to a timestamp on assignment, so the first sync would fail.

**Change:** `source_row."latestEventAt"::timestamptz` and `moose_row."isPrevented"::text`. Both are no-ops on the
reference schema. The preflight check reports any value of the time column that does not start with a date.

### 1.4 Computed columns carry their flat-row names

**Where:** `computed_rows` and the `INSERT ... SELECT` list in `write_eagle_rows`.

**Problem:** 22 columns were selected as `source_row."isGrazing"` and later listed by their source name. The
write list therefore mixed source names and flat names, and depended on source names staying apart from the flat
aliases.

**Change:** every computed column is aliased (`source_row."isGrazing" AS is_grazing`), and the `SELECT` list now
equals the `INSERT` column list. No behaviour change.

### 1.5 Entity-data signals compare data columns only, never `updatedAt`

**Reference:** besides the data columns, the entity-data comparisons of `eagle`, `moose`, `otter`, `fox` and
`badger` also compared `"updatedAt"`. Any write that touched a row, whatever it changed, produced an entity-data
change-log row for every eagle attached to it. For `otter` that was the only entity comparison.

**Change (you asked for "specific columns only, not general changes"; removing the `updatedAt` comparison is what
follows from that):** `updatedAt` is not compared anywhere and is not in the names file. No column of any table
is altered. An entity-data row is written only when a column the entity shows has changed:

| Source | Columns that raise the entity-data signal (kind 0, impact 2) | Columns that re-sync the flat row (kind 0, impact 3 = board + entity data) |
| --- | --- | --- |
| `eagle` | `pelt`, `attackableIds`, `reducedEntity`, `connectedPlans`, `linkStatus` | every column the flat row is computed from |
| `moose` | `pelt`, `isRestricted`, `essenceId`, `name` | `meadow`, `biteCause`, `code`, `hasPartner`, `isPrevented`, `location`, insert, delete |
| `mooseEssence` | `name`, insert, delete | none |
| `otter` | none | `name`, insert, delete |
| `fox` | `number`, `denId` | `denId`, `name`, `owlCall`, `owlId`, `boarId`, insert, delete |
| `owl` | `name`, `number`, insert, delete | none |
| `boar` | `number`, insert, delete | `name`, insert, delete |
| `badger` | `pelt`, `ref`, `name`, insert, delete | none |

Apart from the missing `updatedAt` comparison this is the reference, column for column. The two additions are
`moose.name` and `badger.name`: in the reference both live inside the `pelt` document, which is compared; in the
actual schema either may be a column of its own, so the names file can name it (a column or a JSON path) and it
is compared as well.

**One consequence to accept:** the entity document's own `updatedAt` field is the greatest `updatedAt` of the
eagle, its moose, otter, fox and badgers. A write that changes `updatedAt` and no column above no longer
notifies, so a client keeps the previous `updatedAt` value until another change arrives. Every other field of
the document is unaffected. If a column is added to the entity query later, it must be added to the comparison
of its table.

### 1.6 Entity-only fields stay in the source tables (as in the reference)

For one day the kit carried eight extra flat columns (`moose_name`, `moose_essence_name`, `fox_number`,
`owl_name`, `owl_number`, `boar_number`, `badger_ids`, `badger_names`), from the gap list that assumed the
service reads the flat row only. **They are removed again (your decision):** at most about 30 entities are open
on a board at a time, so the service reads these fields from the source tables by id, as the reference service
does.

What this means:

- The flat table has exactly the columns of the reference. It holds what a board filters, groups and sorts by.
- A change to an entity-only field writes one small entity-data row per attached eagle. It does not compute any
  flat row again and does not move a flat row's version. Renaming an owl no longer rewrites every eagle of it.
- The service needs an entity query against the source tables, as `eagle-entity.queries.ts` in the reference.
  That is service code and not part of these migrations.
- The hornet display names (`hornet_trumpets`) stay in the flat row, as in the reference: filters use them.
- `moose.name` and `badger.name` may still be given as a column or as `{ "jsonColumn": ..., "path": [...] }`.
  They are compared only.

## 2. Changes needed because the reference left a gap

### 2.1 Every required source index is created, before the load

**Where:** `board_source_indexes`, `board_health`, `board_maintenance`, `board_initial_build`.

**Problem:** the reference lists 17 required source indexes in the health view, creates only one of them
(the eagle's elephant-id array), and checks the list only in the last migration, after the load. A missing
index is then found after the whole load ran with table scans under source write locks. The first port hit this:
no index on the ticket's eagle-id array, 29 s per 500 rows, 0.38 s with it.

**Change:**
- `board.required_source_indexes()` is the one list. `board.missing_source_indexes()` reports the unserved ones.
  `board.create_missing_source_indexes()` creates each as `board_<table>_<column>` with the comment
  `board source index`, and is called by migration `board_source_indexes`. An existing valid index that leads
  with the column is reused, whatever its name.
- `board.index_problems` reads the same list.
- `board_initial_build` refuses to start while a lookup has no index.
- `board.restore_after_source_replacement()` creates every missing one, not only the one it knew.
- The rollback drops only indexes that carry the board comment.

**Cost you should know:** these indexes are built inside the migration, not concurrently, so writes to a table
wait while its index is built. To avoid that on a large table, create the index concurrently by hand before the
install; the migration then finds it and creates nothing.

### 2.2 A first migration removes the first port

**Where:** new migration `board_remove_first_port`, applied first.

**Problem:** the first port uses the same schema name `board` with different tables. The reference creates its
tables with `IF NOT EXISTS`, so on INT it would keep the old `change_log` and `change_log_cleanup` silently and
fail later, or work on wrong tables.

**Change:** if a `board` schema exists without `board.install_state`, the migration drops every trigger that calls
a function of that schema, then drops the schema. It refuses if a view outside the schema reads it, and does
nothing where no Board exists. Source indexes of the first port stay and are reused. Its down migration does
nothing. The first port's four migration folders are left as they are; whether to delete them from the
repository is your decision.

### 2.3 The trigger functions are four migrations instead of one

**Reference:** one migration, `board_source_trigger_functions`, held every lookup helper and all trigger
functions: about 700 lines, with the comparisons written as long `OR` chains on shared lines.

**Change:** same functions, same logic, four migrations, sixteen in total:

| Migration | Holds |
| --- | --- |
| `board_source_lookups` | `eagle_ids_by_column`, `eagle_ids_by_json_member`, `eagle_ids_by_badger_ref`: from a changed source row to the eagles it belongs to |
| `board_entity_trigger_functions` | eagle, moose, essence, otter, fox, owl/boar, badger: a change to a flat column re-syncs flat rows; a change to an entity-only column writes an entity-data row |
| `board_membership_trigger_functions` | wolf, hawk, elephant, hornet, policy, score: a change moves eagles in or out of a list |
| `board_notification_trigger_functions` | preset, wolf/hawk names, filter options: change log only, no flat row |

Every compared column is on its own line, and every function is followed by its own
`REVOKE ALL ON FUNCTION ... FROM PUBLIC`. `board_health` now comes before `board_maintenance`, because
maintenance reads the health views. Proof that behaviour did not change: the same write script on
the kit before and after the split gave identical flat rows and an identical change log, row for row in order.

### 2.4 The array comparisons state the array type

**Problem:** the row computation and three lookups compare an array column with a built array
(`"preyIds" @> ARRAY[code]::varchar[]`). The reference wrote `varchar[]` because its columns are `varchar[]`.
PostgreSQL has no `text[] @> varchar[]` operator, so on a `text[]` column every such statement fails. I
reproduced the failure.

**Change:** the names file states the type of each of the four array columns (`arrayTypes`: `"varchar[]"` or
`"text[]"`), the templates cast to that type, the render refuses any other value and the preflight check
compares the stated type with the catalog. The cast matches the column exactly, so the GIN index is used in
both cases (checked with sequential scans disabled).

### 2.5 The join targets are in the required-index list

**Problem:** the list of 2.1 covered the columns the triggers look eagles up by. The row computation also joins
from an eagle to `moose.id`, `otter.id`, `boar.id`, `hawk.id`, `elephant.id` and `hornet.id`. In the
reference these are primary keys. In the actual schema nothing guaranteed that, and `hornet` is a base table
chosen by the agent.

**Change:** these columns are in `board.required_source_indexes()`, so a missing one is created by the install,
reported by `board.index_problems`, and blocks the initial build. Where a primary key exists nothing is created.

### 2.6 The initial build takes one lock statement per table

The reference locked all source tables in one long statement. The kit writes one `LOCK TABLE ... IN SHARE MODE`
line per table the load reads (the same tables as the reference), so the list can be read and checked.

### 2.7 Smaller corrections from the review

- **`on_otter_change`** had one entity-data statement whose only condition was the `updatedAt` comparison.
  With that comparison gone the statement had nothing left to compare and is removed. The otter name is a flat
  column, so a rename, an insert and a delete still re-sync the eagles and are reported.
- **`on_eagle_change` and `on_moose_change`** built their entity-data query as a string and ran it with
  `EXECUTE`. It is now plain SQL: readable, checked when the function is created, planned once.
- **Preflight** now stops on a compared column of type `json` or `xml`. PostgreSQL has no equality for these
  types, so `IS DISTINCT FROM` on such a column fails inside the trigger, which would fail the application's
  write. A JSON-path name column must be `jsonb` for the same reason.

## 3. Changes that only make a rename mechanical

- **Optional columns.** In the entity-data comparisons, each compared column is on its own line. A column given
  as `null` in the names file removes its line. This is allowed for `eagle.reducedEntity`, `eagle.connectedPlans`,
  `eagle.linkStatus`, `moose.isRestricted`, `moose.essenceId`, `fox.number`. Any other column given as `null` stops the render.
- **Optional essence table.** `"mooseEssence": null` leaves out its trigger function, its trigger set and the
  index requirement on `moose.essenceId`: 18 sets, 54 triggers.

### 3.1 Operation scripts

`render.mjs` also writes `operations/`: status, drain the queue, clean the change log, rebuild, count stale rows,
restore after a source table was replaced, and an emergency removal. They add no SQL object: each one calls a
function, procedure or view of the reference, by the name this install gave it. The emergency removal repeats
the logic of the removal migration (2.2) and also drops the source indexes the Board created. `OPERATIONS.md`
tells the agent when and how to run each.

## 4. What was verified, and what was not

Run on PostgreSQL 14 with PostGIS 3.4, on the synthetic schema, through `psql` with one transaction per migration:

- **Against the original reference Board** (`db/board`, installed as it is): the kit rendered with the reference
  names has the same flat-table columns, and after 55 source statements (every trigger set, and insert, update
  and delete of every entity-only source) the flat rows are identical and the change log is identical, row for
  row in order (92 rows). The one difference is the intended one: seven statements that change only
  `updatedAt` write 13 change-log rows on the reference and 0 on the kit.
- A second source schema with different schemas, table names and column names, a boolean "blocked" column, a
  `varchar` time column, three missing indexes and a fake first port: preflight clean, all 16 migrations apply,
  after-install checks pass, the first port's triggers are gone, four source indexes were created.
- After the same 21 source writes (every trigger set) on both installs: flat rows identical, change log identical
  as a set of rows, queue empty.
- A third variant with Board words replaced, no essence table and five absent columns installs and passes.
- Rollback of all 16, newest first, leaves no board schema, trigger or board index and all source rows; re-apply
  works.
- After all writes, recomputing every flat row from the sources changes no row, on all variants, including one
  where every optional name and number column is given as `null`.
- Every operation script, on the reference names and on the variant with replaced Board words: the queue drains
  to 0, expired change-log rows are deleted, a corrupted flat row is counted as stale and repaired by the
  rebuild, a dropped trigger is put back by the restore, the rebuild refuses to run inside a transaction, and
  the emergency removal leaves no schema, trigger or Board index, after which a fresh install passes its checks.
- Preflight reports a wrong column name, a wrong type and a materialized view given as a table. The smoke check
  fails on a trigger function that names a missing column. The probe migration fails and leaves nothing.

Not verified: Hasura itself, the actual schema, real data volumes, load, concurrency. The actual names and the
actual types are known to me only from photographed reports.

## 5. Decisions that are yours

1. **Board names.** By default the Board keeps the reference words (`board.eagle_row`, key `wolf:5`). Fill
   `board.words` and `board.identifiers` in `names.json` before handing the kit over if you want other names.
2. **Nothing drains the queue or cleans the change log in the actual repository.** In the reference the service
   does both. The first port's reports say no service code there reads the `board` schema. Until something calls
   `board.sync_queued_eagles()` and `board.delete_expired_change_log_rows()`, a source statement that touches more
   than 200 eagles (or meets a lock) leaves its rows queued and the flat rows stale, and the change log grows
   without limit. `service/board-service-changes.patch` in the reference package applies to the Herd service only.
3. **The standalone repository** (`db/board/*.sql` and the reference zip) does not have the changes of sections
   1 and 2 yet. It does have the change of 2026-12-13, made in both places: `queue_reason`, `created_at` (was
   `queued_at`) and `updated_at` on the queue, `updated_at` on the flat table, and the flat-row upsert writing
   only when `board.changed_fields()` is not empty. The reference never uses the reason `eagle_locked`, because
   it has no lock attempt; `board.install_state` and its two time columns exist only in the kit.
4. **Hasura metadata.** The instructions tell the agent not to track the Board tables.
