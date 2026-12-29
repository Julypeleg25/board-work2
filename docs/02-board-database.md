# The board schema: how the database keeps the flat rows current

This document explains the design of everything the Board installs in the database: the `board` schema and the
triggers on the source tables. All of it is SQL, in `packages/eagles-db/sql/migrations`. Read
`01-overview.md` first.

> **Names.** Every name in `backticks`, and every name in a diagram, is a name in the code and is translated
> when the document moves to the actual repository.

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
  S -->|up to 200| SY[sync_eagle_rows]
  S -->|more than 200, or the sync failed| Q[(eagle_sync_queue)]
  Q -->|every second, from the database service| D[sync_queued_eagles]
  D --> SY
  D -->|a detail-data change for each drained eagle| L
  T -->|a detail-data change that could not be logged| Q
  SY -->|recompute from the source tables| R[(eagle_row)]
  SY -->|one row for each flat row that really changed| L[(change_log)]
  T -->|changes that do not touch a flat row| L
  R --> API[Board API service reads]
  L --> API
```

Three tables carry the design:

| Table | What it holds | Who writes it |
|---|---|---|
| `board.eagle_row` | One row for each eagle, with everything a board query needs already joined. | `board.sync_eagle_rows`. One exception: the initial build (`0005`) deletes rows whose eagle is gone. |
| `board.change_log` | One row for each change the API service must hear about. | `board.sync_eagle_rows`, the triggers, the queue drain, `board.rebuild` and the initial build. The cleanup deletes from it. |
| `board.eagle_sync_queue` | Eagles whose flat row is still to be recomputed. | The triggers, when they cannot sync at once or cannot log a detail-data change. |

## 3. The flat row

**Code:** `0001-board-tables.sql`.

`board.eagle_row` has one row for each eagle. A board query reads this one table and joins nothing.

Its columns fall into four groups:

| Group | Examples | Used for |
|---|---|---|
| Ids of linked things | `fox_id`, `fox_owl_id`, `fox_boar_id`, `otter_id`, `wolf_ids`, `hawk_ids`, `elephant_ids`, `campaign_ids` | The selection: which eagles a board is about. |
| Values of the eagle and its moose | `trail_step`, `grove_rank`, `remark`, `moose_code`, `moose_location` | Filters and sorting. |
| Names of linked things | `fox_name`, `boar_name`, `wolf_names`, `hawk_names`, `elephant_call_signs` | Group titles. |
| Flags computed from other tables | `has_policy`, `moose_exists`, `moose_has_partner` | Filters. |

The indexes follow the selection: an index on each single id, a GIN index on the wolf, hawk, elephant
and hornet id arrays, and a GiST index on the location (`0006-board-row-indexes.sql`). Three of them, on
`otter_id`, `hornet_ids` and the location, cover only rows that have a moose. `campaign_ids` has no
index.

**Why a flat table.** Two reasons, the first being the one it was built for:

1. **Read speed.** The joins are done once, when a source row changes, and not on every fetch of every open
   board. A board query is a filter over one indexed table.
2. **Knowing what a change affects.** Each eagle is one row, so a change can be described as "these columns
   of this eagle changed". That is what lets the API service skip the queries a change cannot affect.

## 4. The sync: recompute, never patch

**Code:** `board.sync_eagle_rows` in `0002-board-row-sync.sql`.

There is one way a flat row is written: `board.sync_eagle_rows(eagle_ids)` reads the source tables for those
eagles, computes their complete flat rows, and writes them. It is one SQL statement:

1. Read the eagles from `herd.eagle`, and their current flat rows.
2. Compute each new flat row with all the joins.
3. Insert it, or update the existing one **only if some column differs** (`board.changed_fields`).
4. Delete the flat row of any requested eagle that no longer exists in the source.
5. Write one `board.change_log` row for each flat row that was inserted, changed or deleted.

It returns the number of rows it logged, which is the number of flat rows that really changed.

This shape is the centre of the design, and four properties follow from it:

- **A trigger does not need to know what changed, only whom it concerns.** Every trigger does the same thing:
  work out which eagles a statement could affect and pass their ids on. How to compute a flat row is written
  once.
- **Syncing an eagle that did not change costs a read and writes nothing.** A trigger can name too many
  eagles safely. No row is written, and no change is logged, so no board fetches again.
- **Any stale row is repaired by syncing its eagle again.** The queue, the rebuild and the stale-row count are
  all the same function called with different ids.
- **The change log is exact.** A log row exists only when a flat row differs from what it was, and it lists
  the columns that differ.

### 4.1 Two syncs of one eagle never run at once

Before it reads anything, the sync takes a transaction-level advisory lock for each eagle
(`board.eagle_lock_key`), in sorted order, and keeps it until its transaction ends. A second sync of the same
eagle waits for the first to commit.

The function also refuses to run under any isolation level other than `READ COMMITTED`. The lock gives the
order; the isolation level makes the later sync see the earlier one's result. Under `READ COMMITTED` the
statement that follows the lock sees everything committed up to that moment, including what the sync it waited
for wrote. Under a stricter level it would compute from the picture it had before the wait, and could
overwrite a newer flat row with older data without any error.

This relies on the replicator writing the source tables under `READ COMMITTED`, the PostgreSQL default. A
writer under a stricter level is not failed. The sync refuses to run (error `25001`), `board.sync_or_queue_eagles`
catches that, and the eagles go to the queue with the reason `sync_failed`. The drain, which runs under
`READ COMMITTED`, syncs them about a second later. No test covers this path.

The initial build is the one caller that skips these locks; see
[decision 002](decisions/002-initial-build-is-a-migration-that-locks-source-writes.md).

### 4.2 What the lock does not cover

The sync reads the source tables as its own transaction sees them. When two transactions change the two ends
of one link at the same time, each one's trigger computes the flat row without the other's uncommitted row,
and the row can stay wrong with nothing in the queue. This was reproduced. A recheck after commit was built
and removed, because it adds a write to every statement on a parent table and such overlapping writers have
not been shown to exist in production. `board.count_stale_rows` measures whether it happens: it runs the real
sync over every eagle, counts what would change, and rolls everything back.

## 5. The triggers

**Code:** `0003-board-source-triggers.sql`.

### 5.1 The trigger functions

The functions are named `board.on_<table>_change`. Most source tables have their own. Two pairs share one:
`herd.owl` with `herd.boar` (`board.on_owl_or_boar_change`), and `herd."eaglePolicy"` with
`herd."eagleScore"` (`board.on_eagle_policy_or_score_change`). `herd.wolf`, `herd.hawk` and `herd.boar` carry
more than one function each (5.5). That makes 15 functions on 15 tables in 19 installations.

Those that keep the flat row current have
the same three steps (two of them, for `herd.badger` and `herd."mooseEssence"`, only log a detail-data change;
see 5.5):

1. **Find the changed source rows that matter.** For an update, the function compares the old and new rows
   and keeps only those where a column the flat row uses is different. An update of any other column stops
   here.
2. **Find the eagles they concern.** For the eagle table, the eagle itself. For another table, the eagles that
   refer to the changed rows, through one of three helpers: `board.eagle_ids_by_column` (a plain id column),
   `board.eagle_ids_by_json_member` (a JSON list), `board.eagle_ids_by_badger_ref`.
3. **Pass the ids to `board.sync_or_queue_eagles`.**

Fifteen tables carry these triggers. `board.install_source_triggers` creates three triggers for each
installation, one each for insert, update and delete. Nineteen installations make 57 triggers.

### 5.2 Statement triggers, not row triggers

The triggers are `FOR EACH STATEMENT` and read the statement's old and new rows as tables (`old_rows`,
`new_rows`). A statement that changes a thousand rows runs the function once and syncs the affected eagles in
one call. This fits how the source tables are written: by the replicator, many rows in a statement.

### 5.3 They fire for every writer

The triggers are set to `ENABLE ALWAYS`, so they also fire in a session that runs with
`session_replication_role = replica`, where ordinary triggers are skipped. The Board must not depend on how the
writer connects: with ordinary triggers, a writer in that mode would leave the flat table unchanged with no
error anywhere.

Whether the replicator writes in that mode is not confirmed; it does not change the choice. The cost is that
the triggers also fire in a bulk load or restore whose operator set that mode to skip triggers. Such a load
runs slower, and the flat rows are correct after it.

The trigger functions are `SECURITY DEFINER` with a fixed `search_path`. They run as the owner of the board
schema, so the role that writes the source tables needs no rights on `board`.

### 5.4 Sync now, or queue

`board.sync_or_queue_eagles` decides:

| Case | What happens |
|---|---|
| Up to 200 eagles (`board.inline_limit()`) | `board.sync_eagle_rows` runs inside the writer's transaction. The flat rows commit together with the source change. |
| More than 200 eagles | The ids go to `board.eagle_sync_queue` with the reason `large_statement`. The writer is not slowed by a large sync. |
| The sync raised an error | The error is caught, a warning is raised, and the ids go to the queue with the reason `sync_failed`. |

**A failed sync never fails the writer.** The source tables belong to someone else; an error in the sync
must not roll back their statement. The same holds for logging a detail-data change
(`board.log_entity_data_changes`). It does **not** hold for the rest of a trigger function: the lookups that
find the affected eagles, the insert into the queue, and the change-log inserts of
`board.on_preset_change`, `board.on_wolf_or_hawk_name_change`, `board.on_filter_option_source_change` and
`board.on_otter_change` are not guarded. An error there fails the writer's statement. The price is that a flat row can be behind until the queue is
drained.

### 5.5 Changes that do not touch a flat row

Some source changes matter to a client but leave every flat row as it is. The triggers write these straight
to `board.change_log`:

| Change | Logged by | Who listens |
|---|---|---|
| An eagle's detail data changed (data that is shown in the detail view but is not a board column) | `board.log_entity_data_changes` | The entity stream |
| A preset's lists of ids changed | `board.on_preset_change` | Board queries that select that preset |
| A wolf or hawk was added, removed or renamed | `board.on_wolf_or_hawk_name_change` | Board queries grouped by it; for a hawk, filter-options queries too |
| A table the filter options are read from changed | `board.on_filter_option_source_change`, `board.on_otter_change` | Filter-options queries |

## 6. The change log

**Code:** table in `0001-board-tables.sql`.

A row of `board.change_log` is a message to the API service. Its columns are chosen so that the service can
decide, without a query, which of its open queries the change can affect.

| Column | Meaning |
|---|---|
| `sequence` | The order of insertion. |
| `transaction_id` | The transaction that wrote the row. The service reads by this, not by `sequence`, because rows become visible in commit order and not in insert order. |
| `kind` | `0` an eagle: its flat row, or its detail data alone. `1` a preset. `2` a row of another source table, or the key `entities:*`, which tells the entity stream to fetch everything again. |
| `eagle_id`, `operation` | Which eagle, and `U` or `D`. |
| `keys` | The texts a query can depend on, such as `fox:12`. For an eagle change, the keys of the row **before and after**, so that a board the eagle just left is told too (`board.selection_keys`). |
| `changed_fields` | The flat-row columns that differ. Not set for an insert or a delete. |
| `impact` | Bit flags: `1` board queries, `2` the entity stream, `4` filter options. |
| `source_table` | The table, for kind `2`. |

Rows older than three hours are deleted by `board.delete_expired_change_log_rows`, called hourly by the database
service.

How the service uses these columns is in `04-board-api-service.md`, sections 3 and 4.

## 7. The queue

**Code:** `board.sync_queued_eagles` in `0004-board-maintenance.sql`.

The database service calls `board.sync_queued_eagles(500)` every second. One call:

1. Takes up to 500 queue rows that never failed, and syncs their eagles in one call.
2. If that fails, syncs each of them alone, so one bad eagle does not hold back the rest. Each one that fails
   alone gets its `failed_attempts` raised.
3. Then retries rows that failed before, each alone, but only those whose last attempt is old enough: 10
   seconds for each failed attempt, 5 minutes at most (`board.queue_retry_delay`).

Rows are taken with `FOR UPDATE SKIP LOCKED`, so two callers at once take different rows and neither waits.

A queue row holds `eagle_id`, `queue_reason`, `created_at`, `updated_at` and `failed_attempts`. The table has
no rule of one row for each eagle: an eagle changed by two large statements is in it twice, and both rows are
removed by one sync. A row is removed when its sync succeeds, also when the eagle no longer exists: the sync
then deletes the flat row, logs the delete with the keys the row had, and the queue row goes.

For each eagle it syncs, the drain also logs an entity-data change. **Reason to confirm with the owner.** The
writer's reading: an eagle can be in the queue because its entity-data change could not be logged
(`change_log_failed`), so the drain logs it for every queued eagle.

## 8. How the SQL is divided

| File | Holds |
|---|---|
| `0001-board-tables.sql` | The three tables, and the two indexes of the change log. The queue has its primary key only. |
| `0002-board-row-sync.sql` | `board.sync_eagle_rows` and its helpers (`board.selection_keys`, `board.changed_fields`, `board.eagle_lock_key`); `board.rebuild`. |
| `0003-board-source-triggers.sql` | `board.sync_or_queue_eagles`, the helpers that find eagles, the trigger functions, `board.install_source_triggers`, and the list of installations. |
| `0004-board-maintenance.sql` | The queue drain, the change-log cleanup, `board.count_stale_rows`, `board.missing_and_leftover_rows`, and the views `board.trigger_status` and `board.health`. |
| `0005-board-initial-build.sql` | Fills the flat table for the first time. |
| `0006-board-row-indexes.sql` | The indexes of the flat table. |
| `0007-board-source-index.sql` | The one index the Board needs on a source table. |

The order is a dependency order: tables, then the function that writes them, then the triggers that call it,
then the jobs, then the data.

## 9. What the design costs

- **Every source write pays for a trigger**, also a write that changes nothing the Board uses. That one costs
  a comparison of old and new rows.
- **A write that does concern the Board pays for the sync** inside its own transaction, up to 200 eagles.
- **The list of columns is written in several places** that must agree: the table, the sync's select, insert
  and update lists, `board.changed_fields`, and the comparison in the trigger of the table the column comes
  from. `tools/sql/verify-board-query-metadata.mjs`, which runs as part of `npm run typecheck`, checks that
  the table, the sync's insert and update lists, `board.changed_fields` and the API service's
  `EAGLE_BOARD_ROW_COLUMN` hold the same columns, and that `board.on_eagle_change` watches every eagle column
  the sync reads. It reads every migration in order: the table with the columns later files add, drop or
  rename, and each function from the last file that defines it.
- **A flat row can be behind**: while its eagle is in the queue, and in the overlap case of 4.2.
- **The triggers live on tables the Board does not own.** When those tables are dropped and replaced, the
  triggers are gone. Nothing puts them back yet.

## 10. Changing this code

Every change is a new migration file; see
[decision 001](decisions/001-migrations-are-plain-sql-files-applied-forward-only.md).

- **A new column in the flat row** touches, in one migration: the table (`ALTER TABLE`), the whole of
  `board.sync_eagle_rows` again with the column in its select, insert and update lists, the whole of
  `board.changed_fields` again, and the trigger function of the source table the value comes from, with the
  column added to its comparison. Then every eagle must be synced once, or old rows keep the default. In the
  API service, add it to `EAGLE_BOARD_ROW_COLUMN`.
- **A new source table** needs a trigger function with the three steps of 5.1, a call to
  `board.install_source_triggers`, and the new trigger count in the database service's verify. The initial
  build finds the table by itself: it locks every table that has a Board trigger.
- **A new kind of message to the service** is a new value of `kind` or a new bit of `impact`. Both are read by
  constants in the API service (`CHANGE_KIND`, `QUERY_IMPACT`), which must change with it.
- **Do not write `board.eagle_row` from anywhere but the sync** (the initial build's delete is the one exception). Everything in section 4 depends on it.
