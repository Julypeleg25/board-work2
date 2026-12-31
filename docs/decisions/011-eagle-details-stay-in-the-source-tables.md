# 011. Eagle details stay in the source tables, and their documents are compared whole

**Status:** in force.
**Applies to:** the columns of `board.eagle_row`; the second comparison in the trigger functions of
`board_entity_trigger_functions`; `EAGLE_ENTITY_DATA_SQL` in the service.

## The decision

`board.eagle_row` holds only what a board selects, filters, groups and sorts by. The rest of what a client shows
of an eagle (the `pelt` documents of the eagle and its moose, the badgers, `reducedEntity`, `connectedPlans`) is
not in it. `eaglesByIds` reads it from the source tables.

A change to such data is still reported. The trigger writes a `board.change_log` row with the eagle's id and
only the `ENTITY_DATA` impact, and computes no flat row. The log row holds no values and wakes no board query.
So the change log reports changes to more columns than the flat table has.

A trigger compares each `pelt` as one value. It does not name fields inside it.

## Why the details are not in the flat table

**The flat table stays focused and small.** It has one purpose, answering board queries, and holds only the columns
those queries use. The `pelt` documents are large, and with them every row would be much wider. The points
below follow from this.

**No board query would read them.** A board result holds eagle ids only.

**They are read for few eagles at a time.** `eaglesByIds` finds the eagles on the screen by primary key and
joins the source tables for those only. A board query covers many eagles, and that is what the flat table is for.

**Every change to a detail would compute a flat row again.** A new `pelt` of one moose would rewrite the flat row
of every eagle that points at that moose, although no board shows anything different.

## Why the whole `pelt` is compared

**`eaglesByIds` returns the whole `pelt`,** of the eagle, of its moose and of each badger. The version a client
compares is an md5 of everything `eaglesByIds` returns. If a trigger left out one field of `pelt`, a change to
that field would be reported to nobody, and the client would keep showing the old value with no error.

**It is the whole document, not the whole row.** The other columns are compared one by one, and only those that
the flat row or `eaglesByIds` uses. A change to `herd.eagle.delay` or `herd.eagle.scope` is not reported.

## Why not `dataversion`

Each row of `herd.eagle` and `herd.moose` has a `dataversion`. (The one in `herd.eagle_sync` and `herd.moose_sync`
is a counter for the whole table and names no eagle.) Comparing it would be one short comparison in place of the
list of columns. It is not used, because it says that the row has a new version, not what changed in it:

- **It cannot tell the two kinds of change apart.** A trigger must know whether to compute the flat row again or
  only to report a detail change. With `dataversion` alone, every change would do both.
- **It would report changes nobody sees.** A new version caused by a column that neither the flat row nor
  `eaglesByIds` uses, such as `delay`, would still be reported.

## The price

- A change to a `pelt` field that no screen shows is reported too. The service computes the version again, and
  a client that shows the eagle fetches it again.
- `eaglesByIds` joins the source tables on every call.
- **A change to `updatedAt` alone is not reported.** `eaglesByIds` returns the latest `updatedAt` of the eagle,
  its moose, otter, fox and badgers, but no trigger compares that column. Comparing it would report every write
  that sets it, whether or not anything else changed. A client can hold an older `updatedAt` until something
  else of that eagle changes. The metadata check (`tools/sql/verify-board-query-metadata.mjs`) leaves the eagle's `updatedAt` out on purpose.

## What breaks if you change it

- **Comparing `dataversion` in place of the columns:** nothing shows wrong data as long as every write that changes
  a row also changes its `dataversion`. But flat rows are computed again, and eagles reported, for changes no client
  can see.
- **Comparing only some fields of `pelt`** while `eaglesByIds` still returns all of it: a change to any other
  field never reaches a client. First make `eaglesByIds` return fewer fields, then compare exactly those.
- **Returning a new column from `eaglesByIds`** without comparing it in the trigger function of its table: the
  same silent failure. The skill `add-eagle-detail-field` gives every place.
- **Moving a detail into the flat table** because a card shows it: each change to it computes flat rows again,
  and no board query gains anything. A column belongs there only when a board selects, filters, groups or sorts
  by it.

More: `docs/02-flat-table-sync-and-triggers.md` sections 3, 5.1 and 5.5, and
`docs/04-api-service-shared-live-queries.md` section 6.
