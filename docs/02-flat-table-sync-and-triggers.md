# The board schema: how the database keeps the flat rows current

This document explains the design of everything the Board installs in the database: the `board` schema and the
triggers on the source tables. All of it is SQL, in `packages/board-db/sql/migrations`: one folder for
each migration, named in this document by its folder name. Read `01-architecture-overview.md` first.

## 1. The problem

A board is a list of eagles, selected, filtered, grouped and sorted by data that lives in about fifteen source
tables: the eagle itself, its moose, fox, boar, otter, wolves, hawks, elephants, hornets, policy and
scores. Some links are plain ids. Others are arrays or JSON lists on one side of the link.

Two things are needed from the database:

- **A board query must be cheap.** It runs again every time something relevant changes, for every distinct
  open board.
- **The API service must be told what changed, precisely.** It cannot afford to run every open query on every
  change.

The Board does not own the source tables and may not change how they are written. Only the replicator writes
them, often many rows in one statement.

## 2. The design in one picture

```mermaid
flowchart TD
  W[Replicator statement on a source table] --> T[Statement trigger: on_..._change]
  T -->|ids of affected eagles| S{sync_or_queue_eagles}
  S -->|up to 200, none locked by another transaction| SY[write_eagle_rows]
  S -->|more than 200, an eagle is locked, or the sync failed| Q[(eagle_sync_queue)]
  Q -->|every second, from the database service| D[sync_queued_eagles]
  D -->|sync_eagle_rows: lock each eagle first| SY
  D -->|a detail-data change for each drained eagle| L
  SY -->|recompute from the source tables| R[(eagle_row)]
  SY -->|one row for each flat row that really changed| L[(change_log)]
  T -->|changes that do not touch a flat row| L
  R --> API[Board API service reads]
  L --> API
```

Three tables carry the design:

| Table | What it holds | Who writes it |
|---|---|---|
| `board.eagle_row` | One row for each eagle, with everything a board query needs already joined. | `board.write_eagle_rows`, and nothing else. |
| `board.change_log` | One row for each change the API service must hear about. | `board.write_eagle_rows`, the triggers, the queue drain and the two rebuilds. The cleanup deletes from it. |
| `board.eagle_sync_queue` | Eagles whose flat row is still to be recomputed. | The triggers, through `board.sync_or_queue_eagles`, when they do not sync at once. |

## 3. The flat row

**Code:** `1796256000001_board_tables`.

`board.eagle_row` has one row for each eagle. A board query reads this one table and joins nothing.

One exception: a board grouped by wolf or by hawk, with wolves or hawks selected, also reads their names
from `herd.wolf` or `herd.hawk`.

Its columns fall into four groups:

| Group | Examples | Used for |
|---|---|---|
| Ids of linked things | `fox_id`, `fox_owl_id`, `fox_boar_id`, `otter_id`, `wolf_ids`, `hawk_ids`, `elephant_ids`, `campaign_ids` | The selection: which eagles a board is about. |
| Values of the eagle and its moose | `trail_step`, `grove_rank`, `remark`, `moose_code`, `moose_location` | Filters and sorting. |
| Names of linked things | `fox_name`, `boar_name`, `wolf_names`, `hawk_names`, `elephant_call_signs` | Group titles. |
| Flags computed from other tables | `has_policy`, `moose_exists`, `moose_has_partner` | Filters. |

The indexes follow the selection: an index on each single id, a GIN index on the wolf, hawk, elephant
and hornet id arrays, and a GiST index on the location (`1796256000013_board_finish_build`). Every index
covers all rows, also those of eagles without a moose. `campaign_ids` has no index.

**Why a flat table.** Two reasons, the first being the one it was built for:

1. **Read speed.** The joins are done once, when a source row changes, and not on every fetch of every open
   board. A board query is a filter over one indexed table.
2. **Knowing what a change affects.** Each eagle is one row, so a change can be described as "these columns
   of this eagle changed". That is what lets the API service skip the queries a change cannot affect.

**What it leaves out.** The details a card shows, such as the `pelt` documents and the badgers, are not in the
flat row. The table is kept focused and small: it holds only what board queries use. `eaglesByIds` reads the
details from the source tables. The reasons are in
[decision 011](decisions/011-eagle-details-stay-in-the-source-tables.md).

## 4. The sync: recompute, never patch

**Code:** `board.write_eagle_rows` and `board.sync_eagle_rows` in `1796256000005_board_row_sync`.

There is one way a flat row is written: `board.write_eagle_rows(eagle_ids)` reads the source tables for those
eagles, computes their complete flat rows, and writes them. It is one SQL statement:

1. Read the eagles from `herd.eagle`, and their current flat rows.
2. Compute each new flat row with all the joins.
3. Insert it, or update the existing one **only if some column differs** (`board.changed_fields`).
4. Delete the flat row of any requested eagle that no longer exists in the source.
5. Write one `board.change_log` row for each flat row that was inserted, changed or deleted.

It returns the number of flat rows that really changed: inserted, changed or deleted. With
`log_changes => false` step 5 writes nothing. Only the migration `board_source_triggers` passes it, and only
when the flat table is empty: on a first build no board is open yet. When that migration is applied again it
logs every row it corrects.

`board.sync_eagle_rows(eagle_ids)` is the same call with the locks of 4.1 taken first. In this document "the
sync" is `board.write_eagle_rows`, whoever calls it.

This shape is the centre of the design, and four properties follow from it:

- **A trigger does not need to know what changed, only whom it concerns.** Every trigger does the same thing:
  work out which eagles a statement could affect and pass their ids on. How to compute a flat row is written
  once.
- **Syncing an eagle that did not change costs a read and writes nothing.** A trigger can name too many
  eagles safely. No row is written, and no change is logged, so no board fetches again.
- **Any stale row is repaired by syncing its eagle again.** The queue drain and the rebuild are the same
  function called with different ids.
- **The change log is exact.** A log row exists only when a flat row differs from what it was, and it lists
  the columns that differ.

### 4.1 Two syncs of one eagle never run at once

`board.write_eagle_rows` takes no lock itself. Each caller keeps other writers of the same eagles out, with a
transaction-level advisory lock for each eagle (`board.eagle_lock_key`) that is kept until the transaction
ends:

| Caller | How it takes the locks |
|---|---|
| `board.sync_eagle_rows`, called by the queue drain and by `board.rebuild` | In sorted order, waiting. A second sync of the same eagle waits for the first to commit. |
| `board.sync_or_queue_eagles`, called by the triggers | Without waiting (`pg_try_advisory_xact_lock`). If another transaction holds the lock of one of the eagles, nothing is synced and the ids go to the queue (5.4). A source write never waits for a Board lock. |

`board.write_eagle_rows` also refuses to run under any isolation level other than `READ COMMITTED`. The lock
gives the order; the isolation level makes the later sync see the earlier one's result. Under `READ COMMITTED` the
statement that follows the lock sees everything committed up to that moment, including what the sync it waited
for wrote. Under a stricter level it would compute from the picture it had before the wait, and could
overwrite a newer flat row with older data without any error.

This relies on the replicator writing the source tables under `READ COMMITTED`, the PostgreSQL default. A
writer under a stricter level is not failed. The sync refuses to run (error `25001`),
`board.sync_or_queue_eagles` catches that, and the eagles go to the queue with the reason `sync_failed`.
The drain, which runs under `READ COMMITTED`, syncs them about a second later.

`board.rebuild_blocking_source_writes` is the one caller that takes no lock for each eagle: it locks the
source tables against writes for its whole transaction (`1796256000011_board_maintenance`). The migration `board_source_triggers` calls it: for the first build, and again after a replacement of the source tables; see
[decision 001](decisions/001-initial-build-locks-source-writes.md).

## 5. The triggers

**Code:** `1796256000006_board_sync_queue` to `1796256000012_board_source_triggers`.

### 5.1 The trigger functions

The functions are named `board.on_<table>_change`. Most source tables have their own. Three functions serve
two tables each:

| Function | Tables |
|---|---|
| `board.on_owl_or_boar_change` | `herd.owl`, `herd.boar` |
| `board.on_wolf_or_hawk_name_change` | `herd.wolf`, `herd.hawk` |
| `board.on_filter_option_source_change` | `herd.wolf`, `herd.boar` |

So `herd.wolf`, `herd.hawk` and `herd.boar` carry more than one function each (5.5). In all there are 16
functions on 15 tables, in 19 installations.

The 16 functions are of three kinds:

| Kind | Functions | What they do |
|---|---|---|
| Keep the flat row current | The 11 of eagle, moose, otter, fox, owl and boar, wolf, hawk, elephant, hornet, eagle policy and eagle score | The three steps below. |
| Only log a detail-data change | The 2 of `herd.badger` and `herd."mooseEssence"` | Find the eagles and call `board.log_entity_data_changes` (5.5). |
| Only write to the change log | The 3 of `board_notification_trigger_functions` | Insert a row for the readers of 5.5. They find no eagles and sync nothing. |

The three steps of a function that keeps the flat row current:

1. **Find the changed source rows that matter.** For an update, the function compares the old and new rows
   and keeps only those where a column the flat row is computed from is different.
2. **Find the eagles they concern.** For the eagle table, the eagle itself. For most other tables, the eagles
   that refer to the changed rows, through one of three helpers: `board.eagle_ids_by_column` (a plain id
   column), `board.eagle_ids_by_json_member` (a JSON list), `board.eagle_ids_by_badger_ref`. Some functions
   do it another way:
   - eagle policy and eagle score name the eagle in the row itself (`"eagleId"`), and use no helper;
   - hawk, owl and boar, and moose essence first read another source table (`herd.wolf`, `herd.fox`,
     `herd.moose`) to get from the changed row to the rows eagles refer to;
   - elephant uses two helpers and joins their results.
3. **Pass the ids to `board.sync_or_queue_eagles`.**

**Four of these functions compare a second list of columns.** The functions of eagle, moose, fox, and owl
and boar hold two comparisons, and a column belongs in exactly one of them:

| Comparison | Holds | Leads to |
|---|---|---|
| The first | The columns the flat row is computed from. | `board.sync_or_queue_eagles`: the flat row is computed again. Its change-log row reaches the boards and the entity stream. |
| The second, under `IF TG_OP = 'UPDATE'` | The columns only the eagle details show. | `board.log_entity_data_changes`: a change-log row for the entity stream only. No flat row is computed. |

A column in the wrong one fails silently. A flat-row column in the second list never changes the flat row.
A detail-only column in the first list computes the flat row again on every change, for nothing. A column
in neither is not reported at all. So for every column you add, decide
which list it belongs in, and add it to `packages/service/test/source-triggers/source-changes.ts`. That list has
one entry for each column a trigger compares, with the exact flat values and change-log rows it must cause.

`board.on_owl_or_boar_change` has no plain lists: it has named conditions (`renamed`, `renumbered`) that it
combines differently for the two tables.

Fifteen tables carry these triggers. The installations are the rows of the function
`board.expected_source_triggers()`. The migration `1796256000012_board_source_triggers` creates three triggers
for each row, one each for insert, update and delete, named `<prefix>_after_insert`, `<prefix>_after_update`
and `<prefix>_after_delete`. Nineteen installations make 57 triggers.

### 5.2 Statement triggers, not row triggers

The triggers are `FOR EACH STATEMENT` and read the statement's old and new rows as tables (`old_rows`,
`new_rows`). A statement that changes a thousand rows runs the function once and syncs the affected eagles in
one call. This fits how the source tables are written: by the replicator, many rows in a statement.

### 5.3 They fire for every writer

The triggers are set to `ENABLE ALWAYS`, so they also fire in a session that runs with
`session_replication_role = replica`, where ordinary triggers are skipped. The Board must not depend on how the
writer connects: with ordinary triggers, a writer in that mode would leave the flat table unchanged with no
error anywhere.

The cost is that
the triggers also fire in a bulk load or restore whose operator set that mode to skip triggers. Such a load
runs slower, and the flat rows are correct after it.

The trigger functions are `SECURITY DEFINER` with a fixed `search_path`. They run as their owner, which is
the role that ran the migrations, so the role that writes the source tables needs no rights on `board`.

### 5.4 Sync now, or queue

`board.sync_or_queue_eagles` decides:

| Case | What happens |
|---|---|
| Up to 200 eagles (`board.inline_limit()`), none of them locked by another transaction | `board.write_eagle_rows` runs inside the writer's transaction. The flat rows commit together with the source change. |
| More than 200 eagles | The ids go to `board.eagle_sync_queue` with the reason `large_statement`. The writer is not slowed by a large sync. |
| Another transaction is syncing one of the eagles at that moment | All the ids of the call go to the queue with the reason `eagle_locked`. The writer does not wait for the other transaction. |
| The sync raised an error | The error is caught, a warning is raised, and the ids go to the queue with the reason `sync_failed`. |

**A failed sync never fails the writer.** The source tables belong to someone else; an error in the sync
must not roll back their statement. The price is that a flat row can be behind until the queue is drained.

**The rest of a trigger function is not guarded.** An error in one of these fails the writer's statement:

- the comparison of old and new rows, and the lookups that find the affected eagles;
- the reading of the inline limit (`board.inline_limit()`): a value of the setting `board.inline_limit` that
  is not a whole number fails every source write that concerns an eagle;
- the insert into the queue;
- the logging of a detail-data change (`board.log_entity_data_changes`);
- the change-log inserts of `board.on_preset_change`, `board.on_wolf_or_hawk_name_change`,
  `board.on_filter_option_source_change` and `board.on_otter_change`.

A cancelled statement is never caught, also not during the sync: when the writer's own `statement_timeout` runs
out, its statement fails.

### 5.5 Changes that do not touch a flat row

Some source changes matter to a client but leave every flat row as it is. The triggers write these straight
to `board.change_log`:

| Change | Logged by | Who listens |
|---|---|---|
| An eagle's detail data changed (data that is shown in the detail view but is not a board column) | `board.log_entity_data_changes` | The entity stream |
| A preset's lists of ids changed | `board.on_preset_change` | Board queries that select that preset |
| A wolf or hawk was added, removed or renamed | `board.on_wolf_or_hawk_name_change` | Board queries grouped by it; for a hawk, filter-options queries too |
| A table the filter options are read from changed | `board.on_filter_option_source_change`, `board.on_otter_change` | Filter-options queries |

For the first row, a `pelt` document is compared as one value, because `eaglesByIds` returns all of it. Why not only
some of its fields, and why not `dataversion`: [decision 011](decisions/011-eagle-details-stay-in-the-source-tables.md).

## 6. The change log

**Code:** table in `1796256000001_board_tables`.

A row of `board.change_log` is a message to the API service. Its columns are chosen so that the service can
decide, without a query, which of its open queries the change can affect.

| Column | Meaning |
|---|---|
| `sequence` | The order of insertion. |
| `transaction_id` | The transaction that wrote the row. The service reads by this, not by `sequence`, because rows become visible in commit order and not in insert order. |
| `kind` | `0` an eagle: its flat row, or its detail data alone. `1` a preset. `2` a row of another source table, or the key `entities:*`, which tells the entity stream to fetch everything again. |
| `eagle_id` | The eagle's id for kind `0`, the preset's id for kind `1`, and `0` for kind `2`. Never empty. |
| `operation` | `U` inserted or changed, `D` deleted. |
| `changed_at` | When the row was written, which is before its transaction commits. The cleanup counts a row's age from it. |
| `keys` | The texts a query can depend on, such as `fox:12`. For an eagle change, the keys of the row **before and after**, so that a board the eagle just left is told too (`board.selection_keys`). |
| `changed_fields` | The flat-row columns that differ. Not set for an insert or a delete. |
| `impact` | Bit flags: `1` board queries, `2` the entity stream, `4` filter options. The column's default is `3`, and `board.on_preset_change` relies on it: it sets no impact. |
| `source_table` | For kind `2`, one word that names the table: `wolf`, `hawk`, `boar` or `otter`. Not set for `entities:*`. |

Rows older than the retention are deleted by `board.delete_expired_change_log_rows`, called hourly by the
database service. The retention is the service's setting `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS`, three
hours by default.

How the service uses these columns is in `04-api-service-shared-live-queries.md`, sections 3 and 4.

## 7. The queue

**Code:** `board.sync_queued_eagles` in `1796256000006_board_sync_queue`.

The database service calls `board.sync_queued_eagles(500)` every second. One call:

1. Takes the oldest 500 queue rows that are due: rows that never failed, and rows that failed and whose
   `retry_at` has passed. With them it takes every other unlocked queue row of the same eagles, so each eagle
   is synced once however often it was queued. That includes a row whose `retry_at` has not passed: an eagle
   that is waiting for its retry is tried early when a new row for it comes due.
2. Syncs the eagles that never failed in one call. If that fails, it syncs each of them alone, so one bad
   eagle does not hold back the rest.
3. Syncs each eagle that failed before alone.
4. Leaves an eagle whose sync alone fails in the queue, with `failed_attempts` raised and `retry_at` set
   (`board.defer_queue_rows`): 2 seconds after the first failure, then 4, 8 and so on, 5 minutes at most.

It returns the number of queue rows it took, the extra rows of the same eagles included, so the number can
be above 500. Fewer than 500 means no more rows are due.

Rows are taken with `FOR UPDATE SKIP LOCKED`, so two callers at once take different rows and
neither waits for the rows of the other.

A queue row holds `id`, `eagle_id`, `queue_reason`, `created_at`, `updated_at`, `failed_attempts` and
`retry_at`. `queue_reason` is `large_statement`, `eagle_locked` or `sync_failed` (5.4).

- **An eagle can be in the queue more than once.** The table has no rule of one row for each eagle: an
  eagle changed by two large statements is in it twice, and both rows are removed by one sync.
- **A row is removed when its sync succeeds,** also when the eagle no longer exists. The sync then deletes
  the flat row, logs the delete with the keys the row had, and the queue row goes.

For each eagle it syncs, the drain also logs an entity-data change.

## 8. How the SQL is divided

| Folder | Holds |
|---|---|
| `1796256000000_board_schema` | The schema `board`. |
| `1796256000001_board_tables` | The three tables: the flat row, the change log and the sync queue. |
| `1796256000002_board_indexes` | The two indexes of the change log, and the index of the queue on `eagle_id`. |
| `1796256000003_board_source_index_and_trigger_lists` | The two lists of what the Board needs on the source tables: `board.required_source_indexes()`, the lookups the Board makes there, and `board.expected_source_triggers()`, the installations of 5.1. They are a migration of their own because the two migrations that use them are applied again after the source tables are replaced. |
| `1796256000004_board_source_indexes` | `board.missing_source_indexes()`, `board.create_missing_source_indexes()`, and an index for each lookup of the list that no index serves yet. |
| `1796256000005_board_row_sync` | `board.write_eagle_rows`, `board.sync_eagle_rows` and their helpers (`board.selection_keys`, `board.changed_fields`, `board.eagle_lock_key`). |
| `1796256000006_board_sync_queue` | `board.inline_limit`, `board.sync_or_queue_eagles`, `board.log_entity_data_changes`, and the queue drain `board.sync_queued_eagles` with its helpers. |
| `1796256000007_board_source_lookups` | The three helpers that find eagles. |
| `1796256000008_board_entity_trigger_functions` | The trigger functions of the eagle and of the tables an eagle points at with one reference: moose, moose essence, otter, fox, owl and boar, badger. |
| `1796256000009_board_membership_trigger_functions` | The trigger functions of wolf, hawk, elephant, hornet, eagle policy and eagle score. |
| `1796256000010_board_notification_trigger_functions` | The trigger functions that only write to the change log: `board.on_preset_change`, `board.on_wolf_or_hawk_name_change`, `board.on_filter_option_source_change`. |
| `1796256000011_board_maintenance` | The two rebuilds (`board.rebuild`, `board.rebuild_blocking_source_writes`) and the change-log cleanup. |
| `1796256000012_board_source_triggers` | `board.missing_source_triggers()`, `board.create_missing_source_triggers()`, and the triggers. It then runs `ANALYZE` on the trigger tables, cleans the pending lists of the GIN indexes on the tables the Board looks things up in, and fills the flat table: one call of `board.rebuild_blocking_source_writes`. |
| `1796256000013_board_finish_build` | The indexes of the flat table. |

Each folder holds `up.sql` and `down.sql`. `down.sql` removes the objects `up.sql` creates, with two things
to know:

- **The data stays.** Reverting `board_source_triggers` drops the triggers and leaves the flat rows it
  built; reverting `board_finish_build` drops the indexes and leaves the rows. Only `board_tables` drops the
  flat table.
- **Reverting `board_source_indexes` drops only the indexes the Board created,** which it knows by their
  comment. An index that was already there, and served a lookup, is left alone.

`sql/migrations.json` lists the folders in order, each with the state it must be in;
`03-board-db-migrations-and-jobs.md` says how the database service applies them.

The order is a dependency order: tables, then the two lists, then the function that writes the flat row, then
the queue and the trigger functions that call it, then the rebuilds, then the triggers, whose migration
calls a rebuild to fill the flat table, then the indexes of the flat table.

## 9. What the design costs

- **Every source write pays for a trigger**, also a write that changes nothing the Board uses. That one costs
  a comparison of old and new rows.
- **A write that does concern the Board pays for the sync** inside its own transaction, up to 200 eagles.
- **The list of columns is written in several places** that must agree: the table, the sync's select,
  insert and update lists, `board.changed_fields`, and the comparison in the trigger of the table the
  column comes from. The metadata check, which runs as part of `npm run typecheck`, compares most of them
  (`06-local-build-run-and-test.md` 3.1).
- **A flat row can be behind**: while its eagle is in the queue.
- **The triggers live on tables the Board does not own.** When those tables are dropped and replaced, the
  triggers are gone, and the Board follows nothing until the two migrations below are applied again by a
  raised `timesApplied` (`03-board-db-migrations-and-jobs.md` 4.6). The functions for it are `board.missing_source_triggers()`,
  `board.create_missing_source_triggers()` and the same two for the source indexes, in the migrations
  `board_source_triggers` and `board_source_indexes`.

## 10. Changing this code

The SQL is written in the migration folders of `packages/board-db/sql/migrations`. How one is changed,
added, reverted or removed, and what checks it: `packages/board-db/docs/10-board-sql-migration-procedures.md`.

The database service applies a migration once. A folder whose SQL changed after it was applied is not applied
again by itself.

- **A new column in the flat row** touches these places. The steps are the skill `add-flat-row-column`.
  - The table.
  - `board.changed_fields`.
  - `board.write_eagle_rows`, in five places: `source_rows` (only for a column of the eagle's own table),
    `computed_rows`, the insert's column list, the select below it, which is matched to that list **by
    position**, and the update's `SET` list.
  - The trigger function of the source table the value comes from: the column goes into its **first**
    comparison (5.1).
  - In the API service, `EAGLE_BOARD_ROW_COLUMN`.
  - Only for a column a board selects by: `board.selection_keys`, and the columns `previous_rows` and the
    two `RETURNING` lists of `board.write_eagle_rows` hand to it. No skill covers this.
  - **The rows that already exist** get the value only from a rebuild: `board_source_triggers` applied again
    by a raised `timesApplied`, which holds source writes, or `CALL board.rebuild()` by hand, which does
    not (`03-board-db-migrations-and-jobs.md` 4.6, `07-monitoring-and-repair.md` section 5).
- **A value that only the eagle details show** touches no flat row: the column goes into the **second**
  comparison of its table's trigger function (5.1). The steps are the skill `add-eagle-detail-field`.
- **A new source table** needs a trigger function with the three steps of 5.1, a row in
  `board.expected_source_triggers()`, a row in `board.required_source_indexes()` for each lookup it makes in a
  source table, and the new trigger count in `board-migrations.integration.spec.ts`. A table the flat row
  is computed from is also added to the tables the rebuild of `board_source_triggers` locks: that list is written
  out in `board.rebuild_blocking_source_writes` (`1796256000011_board_maintenance`).
- **A new kind of message to the service** is a new value of `kind` or a new bit of `impact`. Both are read by
  constants in the API service (`CHANGE_KIND`, `QUERY_IMPACT`), which must change with it.
- **Do not write `board.eagle_row` from anywhere but `board.write_eagle_rows`.** Everything in section 4
  depends on it.
