# Reference: what the Board consists of

Everything the Board owns is in the schema `board`, except the triggers and the indexes it puts on source
tables.

## The three tables

| Table | Holds | Written by |
|---|---|---|
| `board.eagle_row` | One flat row per row of `{{eagle@schema}}.{{eagle}}`: its own fields, the ids and names of everything linked to it, and the location. | The triggers, the drain and the rebuild. Nothing else writes it. |
| `board.change_log` | One row per change that a reader has to know about. `kind` 0: a flat row was inserted, changed or deleted. `kind` 1: a saved preset changed. `kind` 2: a name or an option list changed. | The triggers and the drain. Rows older than one day are deleted by the cleanup. |
| `board.eagle_sync_queue` | The ids whose flat row has to be computed again, with the reason (`queue_reason`). | The triggers. Emptied by the drain. |

## How a source change reaches the flat row

1. A statement inserts, updates or deletes rows of a source table.
2. The statement trigger of that table runs once, inside the same transaction. It compares the old and the
   new rows and keeps only the rows where a column the Board reads really changed.
3. It finds the main rows those source rows belong to.
4. Up to 200 main rows (`board.inline_limit()`): each is locked for the Board, its flat row is computed and
   written, and the change log gets a row. All inside the source transaction.
5. More than 200, or a main row that another transaction is writing at that moment, or an error: the ids
   go to the queue instead. The source transaction is never blocked and never fails because of the Board.
6. The drain takes queued ids, computes their flat rows and removes them from the queue.

## The source triggers

Each line below is three statement triggers on the table: after insert, after update and after delete,
named `<prefix>_after_insert`, `<prefix>_after_update`, `<prefix>_after_delete`. All are `ENABLE ALWAYS`,
so they also fire for a session that runs as a replica.

| Source table | Trigger name prefix | Function | Effect |
|---|---|---|---|
| `{{eagle@schema}}.{{eagle}}` | `board` | `board.on_eagle_change` | Flat row of the changed row |
| `{{moose@schema}}.{{moose}}` | `board` | `board.on_moose_change` | Flat rows that point to it |
--#if mooseEssence
| `{{mooseEssence@schema}}.{{mooseEssence}}` | `board` | `board.on_moose_essence_change` | Change log only |
--#end
| `{{otter@schema}}.{{otter}}` | `board` | `board.on_otter_change` | Flat rows that point to it |
| `{{badger@schema}}.{{badger}}` | `board` | `board.on_badger_change` | Change log only |
| `{{fox@schema}}.{{fox}}` | `board` | `board.on_fox_change` | Flat rows that point to it |
| `{{owl@schema}}.{{owl}}` | `board` | `board.on_owl_or_boar_change` | Flat rows that point to it through `{{fox@schema}}.{{fox}}` |
| `{{boar@schema}}.{{boar}}` | `board` | `board.on_owl_or_boar_change` | Flat rows that point to it through `{{fox@schema}}.{{fox}}` |
| `{{wolf@schema}}.{{wolf}}` | `board` | `board.on_wolf_change` | Flat rows it lists |
| `{{hawk@schema}}.{{hawk}}` | `board` | `board.on_hawk_change` | Flat rows it is linked to |
| `{{elephant@schema}}.{{elephant}}` | `board` | `board.on_elephant_change` | Flat rows it lists |
| `{{hornet@schema}}.{{hornet}}` | `board` | `board.on_hornet_change` | Flat rows that list it |
| `{{eaglePolicy@schema}}.{{eaglePolicy}}` | `board` | `board.on_eagle_policy_change` | Flat row it belongs to |
| `{{eagleScore@schema}}.{{eagleScore}}` | `board` | `board.on_eagle_score_change` | Flat row it belongs to |
| `{{preset@schema}}.{{preset}}` | `board` | `board.on_preset_change` | Change log only, `kind` 1 |
| `{{wolf@schema}}.{{wolf}}` | `board_name_change` | `board.on_wolf_or_hawk_name_change` | Change log only, `kind` 2 |
| `{{hawk@schema}}.{{hawk}}` | `board_name_change` | `board.on_wolf_or_hawk_name_change` | Change log only, `kind` 2 |
| `{{wolf@schema}}.{{wolf}}` | `board_filter_option_change` | `board.on_filter_option_source_change` | Change log only, `kind` 2 |
| `{{boar@schema}}.{{boar}}` | `board_filter_option_change` | `board.on_filter_option_source_change` | Change log only, `kind` 2 |

Total: @@TRIGGERS@@ triggers. The same list is the function `board.expected_source_triggers()`.

## The indexes on source tables

The Board looks up source rows by the columns that `board.required_source_indexes()` lists. The install
creates an index for a column only when no valid index leads with it. An index the Board created is named
`board_<table>_<column>` and has the comment `board source index`. List them:

```sql
SELECT indexed_table.relname AS source_table, board_index.relname AS index_name
  FROM pg_class board_index
  JOIN pg_index index_entry ON index_entry.indexrelid = board_index.oid
  JOIN pg_class indexed_table ON indexed_table.oid = index_entry.indrelid
 WHERE obj_description(board_index.oid, 'pg_class') = 'board source index'
 ORDER BY 1, 2;
```

## The functions that are called from outside

| Statement | What it does | Who calls it |
|---|---|---|
| `SELECT board.sync_queued_eagles(500)` | Takes up to 500 due queue rows, writes their flat rows, removes them from the queue. Returns the number of queue rows it took; less than 500 means none is due any more. Safe to call from several sessions at once. | The maintenance timer, every 5 seconds |
| `SELECT board.delete_expired_change_log_rows(10000)` | Deletes up to 10,000 change-log rows older than one day. Returns the number deleted. | The maintenance timer, every hour |
| `CALL board.rebuild()` | Computes every flat row again from the source tables and writes those that differ. Commits every 500 rows, so it cannot run inside a transaction. Source writes continue. | A person, when flat rows are suspected to be wrong (`06-problems.md`) |

The inline limit of 200 can be changed for a database with
`ALTER DATABASE <name> SET board.inline_limit = <number>`. New sessions use the new value.

## The maintenance timer

The file `@@TIMER_FILE@@` in the replicator runs the first two statements of the table above for as
long as the replicator runs:

- the drain every 5 seconds, and again at once while a call returns 500,
- the cleanup every hour, and again at once while a call returns 10,000.

The replicator starts one timer for each reality, each on that reality's own database connection. Both
statements write, so they must run on the primary database; the service that reads the Board is connected to a
read replica and cannot run them.
The timer of a reality is started only when the configuration switch `@@TIMER_SWITCH@@` of that reality is
`true`. A failed call is reported to the replicator's log with the text `board maintenance failed` and the
reality, and tried again at the next interval.

After every drain the timer reads the queue and hands three numbers to the replicator, which records them
as metrics for that reality:

- `queuedRows`: all rows in the queue. It should fall back to zero between bursts of changes.
- `failedRows`: rows whose sync failed at least once. Anything above zero needs a look (`06-problems.md`).
- `oldestWaitingSeconds`: the age of the oldest row that has not failed; null when none waits. A value that
  keeps growing means the drain does not keep up or does not run.

The database user of the replicator must be able to run the two functions: it is the user that
Hasura uses, or a member of that role.
