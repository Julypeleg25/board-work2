# 004. A failed sync never fails the writer

**Status:** in force.
**Applies to:** `board.sync_or_queue_eagles`, `board.sync_queued_eagles` and `board.defer_queue_rows` in the migration
`board_sync_queue`.

## The decision

When the sync that a trigger runs raises an error, `board.sync_or_queue_eagles` catches it, raises a
warning, and puts the eagle ids in `board.eagle_sync_queue` with the reason `sync_failed`. The writer's
statement succeeds.

The queue drain then syncs them. It takes eagles that it has not failed on before in one call, and when that call
fails it syncs each of them alone, so one bad eagle does not hold back the rest. An eagle whose sync alone fails
stays in the queue and is tried alone from then on, with a longer wait after each failure: 2 seconds, then 4,
8 and so on, 5 minutes at most.

## Why

**The source tables belong to someone else.** They are written by the replicator, which knows nothing about
the Board. An error in the Board's own computation must not roll back a statement of the system the Board
only reads from.

**A late flat row can be repaired; a refused source write cannot.** A queued eagle is synced again until it
succeeds. A source statement that failed is the replicator's problem to retry, for a fault that is not its
own.

## The price

- A flat row is behind for as long as its sync keeps failing. The client shows the old row until then.
- The writer gets no error, so a fault in the sync must be looked for on the Board's side
  (`docs/07-monitoring-and-repair.md` section 4, step 3):
  - warnings in the database log that begin with `board: sync of` or `board: queued eagle`;
  - queue rows with the reason `sync_failed`;
  - a rising `failed_attempts`, which counts the failures of the drain only. The metric
    `board_db_sync_queue_failed_rows` is the number of queue rows where it is above 0.

## What is not guarded

Only the sync itself is caught. An error in one of these still fails the writer's statement:

- the comparison of old and new rows, and the lookups that find the affected eagles;
- the reading of the inline limit (`board.inline_limit()`), when the setting is not a whole number;
- the insert into the queue;
- the logging of a detail-data change (`board.log_entity_data_changes`);
- the change-log inserts of `board.on_preset_change`, `board.on_wolf_or_hawk_name_change`,
  `board.on_filter_option_source_change` and `board.on_otter_change`.

A source column that a trigger function reads and that was renamed or dropped fails in the first of these,
so it does fail the writer.

A cancelled statement is not caught either, also not during the sync. The time of the sync counts toward the writer's
own `statement_timeout`, and when that runs out the statement fails like any other.

## What breaks if you change it

- **Removing the catch:** any fault in the flat-row computation, for one eagle with unexpected data, fails
  every source statement that syncs that eagle inline.
- **Dropping the queue insert from the catch:** the writer succeeds and nothing syncs the eagle later.
  The row stays wrong until something else changes the eagle or a rebuild runs.
- **Widening the catch to the lookups:** a trigger that cannot find its eagles would let the writer succeed and
  have no ids to queue. The change would be lost, with only a warning in the database log.

More: `docs/02-flat-table-sync-and-triggers.md` 5.4 and section 7.
