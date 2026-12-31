# 003. Statement triggers that sync inside the writer's transaction, up to a limit

**Status:** in force.
**Applies to:** `board.sync_or_queue_eagles` and `board.inline_limit()` in the migration `board_sync_queue`; the
trigger functions in `board_entity_trigger_functions` and `board_membership_trigger_functions`; and the migration
`board_source_triggers`, which creates the triggers.

## The decision

The triggers on the source tables are `FOR EACH STATEMENT`, set to `ENABLE ALWAYS`. Each reads the
statement's old and new rows as tables. When a column the flat row is computed from changed, it finds the eagles
concerned and calls `board.sync_or_queue_eagles`:

- **Up to 200 eagles** (`board.inline_limit()`), none of them locked by another transaction: the flat rows
  are written inside the writer's transaction and commit together with the source change.
- **More than 200 eagles,** or at least one eagle that another transaction is syncing at that moment: all the ids of
  the call go to `board.eagle_sync_queue`. The database service drains the queue every second, 500 rows in a run.

A change that touches no flat row is only written to the change log (`docs/02-flat-table-sync-and-triggers.md` 5.5).

## Why

**Statement triggers fit how the source tables are written.** The replicator writes many rows in one
statement. A statement that changes a thousand rows runs the function once and syncs the affected eagles
in one call.

**Syncing inline makes a small change visible at once.** The flat row commits with the source row, so there
is no moment in which a reader sees the new source data and the old flat row.

**The limit protects the writer.** A statement that concerns many eagles would otherwise hold its
transaction open for a large sync. Above the limit the writer pays for finding the eagles and for an insert into the
queue, not for the sync.

**A locked eagle is queued, not waited for.** The writer never waits for another transaction's sync, and so cannot
deadlock on one.

**`ENABLE ALWAYS` makes the Board independent of how the writer connects.** Ordinary triggers are skipped in
a session that runs with `session_replication_role = replica`. A writer in that mode would leave the flat
table unchanged with no error anywhere.

## The price

- Every write to one of the 15 source tables pays for a trigger, also a write that changes nothing the Board uses.
  That one costs a comparison of old and new rows.
- A flat row is behind while its eagle is in the queue.
- A writer that synced an eagle keeps that eagle's lock until its transaction ends. The queue drain waits for it when
  it takes the same eagle (`docs/03-board-db-migrations-and-jobs.md` section 10).
- The triggers also fire in a bulk load or a restore whose operator set the replica mode to skip triggers.
  Such a load runs slower, and the flat rows are correct after it.

## What breaks if you change it

- **Row triggers in place of statement triggers:** a statement that changes many rows syncs once for each
  row, and the limit, which counts the eagles of one statement, no longer protects a large statement.
- **A higher limit** makes large writes slower. **A lower limit** sends more eagles to the queue, so more
  changes reach the boards about a second later. The limit can be set with the database setting `board.inline_limit`,
  which is read in the writer's session (`docs/08-change-impact-reference.md` 2.1). It must be a whole number: any
  other text fails every source write that concerns an eagle.
- **Ordinary triggers in place of `ENABLE ALWAYS`:** a writer in replica mode changes source rows and the
  flat table never follows. The source tables report counts such a trigger as missing.
- **Waiting for a locked eagle in the trigger:** two writers that touch the same eagles wait for each other
  inside their own transactions, and can deadlock.

More: `docs/02-flat-table-sync-and-triggers.md` section 5.
