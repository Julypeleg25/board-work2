# 002. A flat row is always recomputed whole, never patched

**Status:** in force.
**Applies to:** `board.write_eagle_rows` and `board.sync_eagle_rows` in the migration `board_row_sync`, and
every trigger function in the migrations `board_entity_trigger_functions` and `board_membership_trigger_functions`.

## The decision

There is one way a flat row is written: `board.write_eagle_rows(eagle_ids)` reads the source tables for
those eagles, computes their complete flat rows and writes the ones that differ. It also deletes the flat row of an
eagle that no longer exists. No trigger, job or migration updates single columns of `board.eagle_row`.

A trigger only works out which eagles a statement could affect and passes their ids on.

## Why

**How a flat row is computed is written once.** A trigger does not need to know how the flat row changes, only whom
the change concerns.

**Naming too many eagles is safe.** When a trigger syncs an eagle that did not change, it costs a read: no row is
written and no change is logged, so no board fetches again. A trigger can therefore be careful instead of exact.

**Every stale row has the same repair.** Syncing the eagle again corrects it, whatever made it stale. The
queue drain and the rebuilds use this same function with different ids.

**The change log is exact.** `board.write_eagle_rows` logs a row only when a flat row was inserted, changed or
deleted, and for a change it lists the columns that differ. The API service relies on that list to decide which
queries to run again (`docs/04-api-service-shared-live-queries.md` section 4).

## The price

- A change to one source column reads every source table the eagle's flat row is computed from.
- A write that concerns the Board pays for that inside its own transaction, up to the inline limit
  (decision 003).

## What was not chosen

- **A patch: each trigger updates the columns its source table fills.** Every trigger function would repeat parts of
  the same joins, and each copy could drift from the others.

## What breaks if you change it

- **A statement that updates columns of `board.eagle_row` directly** skips the comparison and the change
  log, so open boards do not hear about the change. The next sync of that eagle does not tell them either when the
  written value is the right one: the row is then already equal, and nothing is logged. When it is another value, the
  sync puts the computed one back.
- **A trigger that patches a column** must be kept equal to the select of `board.write_eagle_rows` by hand.
  When the two differ, the row is wrong until something else syncs the eagle.
- **A second writer of the flat table** also needs the locks of `board.sync_eagle_rows`
  (`docs/02-flat-table-sync-and-triggers.md` 4.1). Without them two transactions can each compute a row
  from data the other is changing, and the later write can be the older picture.
- **Taking the `READ COMMITTED` check out of `board.write_eagle_rows`:** under a stricter isolation level a sync that
  waited for a lock computes from the data as it was before the wait, and can overwrite a newer flat row with an older
  one.

More: `docs/02-flat-table-sync-and-triggers.md` section 4.
