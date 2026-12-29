# What is not built

This document lists what the Board does **not** do, so that nobody assumes it does. It is the place to look
before promising a behaviour, and the place to add a line when a gap is found.

Each item says what is missing, what happens today because of it, and where more is written. The items are
sorted by kind, not by importance.

Not listed here: what the design costs by choice (documents `02`, `03` and `04` each have a section "What the design costs"),
and questions that only production can answer (the owner's file of open production questions).

## 1. Needed, and not built

### 1.1 Putting the triggers back after the source tables are replaced

The source tables are dropped and replaced about once a month. The Board's triggers go with them, and nothing
installs them again.

**Today:** the database service's verify reports the missing triggers within a minute and the pod turns not
ready. From the replacement until someone acts, no change reaches the flat table: boards show old data and no
error appears on them.

**More:** `docs/01-overview.md` section 7, `docs/02-board-database.md` section 9, `docs/03-eagles-db.md`
section 11. The skill `change-board-sql` stops at this case.

### 1.2 Filling the existing rows when a column is added to the flat row

A migration can add a column and teach the sync to compute it. Nothing then computes it for the rows that
already exist: a row gets the new value only when its eagle next changes.

**Today:** the skill `add-flat-row-column` stops and asks the owner how the existing rows are to be filled,
every time. A way through the sync queue was discussed (a queue reason of its own, real changes drained
first, a separate measurement) and is not built or decided.

### 1.3 A regular measurement of flat rows that are wrong

The procedure `board.count_stale_rows` runs the real sync for every eagle, counts the flat rows it would
insert or change, and rolls each chunk back. It costs about as much as a rebuild. Neither service calls it.

**Today:** a flat row that is wrong, for instance after the overlap of 2.1, is found only if someone runs the
function by hand.

### 1.4 Limits on what one client can ask for

There is no limit on the number of subscriptions on a socket, on the number of eagles a socket watches, or on
the length of an id list in a request. The service sets no size limit on a WebSocket message either, on purpose; an HTTP request body is limited to 16 MiB. The
one limit on a result is `HERD_BOARD_RESULT_LIMIT`, on the eagles in a board result.

**Today:** one client can open any number of live queries, each of which the service runs again on a matching
change.

### 1.5 Checks that are not part of the build

The migration rules are held only by a skill's check script, which runs when someone runs it
(`check-migrations.mjs` of the skill `change-board-sql`): an existing migration file was not edited, the
file names and numbers are in order, a changed argument list has its `DROP`, and the trigger count matches
`EXPECTED_TRIGGER_COUNT`. It compares with a git branch, so it is not part of `npm run typecheck`. An
edited migration is the costly one: a database that already applied the file never gets the change.

The other list checks run in `npm run typecheck` (`check:api-lists`): a filter in every place, the API enums
against the models, and the operations against the resolvers.

## 2. Built, then removed

### 2.1 The fix for two overlapping writes

When two transactions change both ends of one link at the same time, each trigger misses the other's
uncommitted row, and a flat row can stay wrong. This was reproduced. A fix was built and then removed: it
adds a write to every statement on a parent table, and writers that overlap this way have not been shown to
exist in production.

**Today:** the case is possible and unmeasured (1.3).

**More:** `docs/02-board-database.md` section 4.2.

## 3. Decided against, or left for later

These are choices, not gaps. Each is listed so that a proposal to add it starts from the record.

| Not done | Status | Where |
|---|---|---|
| Sending only what changed between two board results. | Too complex and too large for now. A possible later change. | `docs/04-board-api-service.md` 5.3 |
| A different shape for the board result. | It matches the original service. May be looked into later if another shape proves better. | `docs/05-packages.md` 2.5 |
| Passing the watched ids when the entity stream is opened. | Decided against; a mutation changes the list instead. | `docs/04-board-api-service.md` 6.2 |
| Two entity streams on one socket. | Not supported: opening a second closes the first. | `docs/04-board-api-service.md` 6.2 |
| Notifications from the database instead of polling. | Not possible on a read replica. | `docs/04-board-api-service.md` 3.1 |
| The initial build as a background job without locks. | Decided against. | `docs/decisions/002-...` |
| `down` migration files, and a step that re-applies changed function files. | Decided against. | `docs/decisions/001-...` |
| Several pods of the database service with a leader. | Decided against; it runs as one pod. | `docs/03-eagles-db.md` |
| Waking the queue drain by a notification. | Not chosen. | `docs/03-eagles-db.md` section 6 |
| An index for each sort option. | None exists. A sort orders the matching rows in memory. | `0006-board-row-indexes.sql` |

## 4. Present, and doing nothing

| What | State |
|---|---|
| `characterType` | Required on the operations that take it, and read by no query. Kept only to match the original. The owner expects to remove it in the actual repo unless it turns out to be required. `docs/decisions/003-...` |
| The queue reason `eagle_locked` | Allowed by the queue table's constraint. Nothing writes it. |
| `convertEnglishKeysToHebrew` | In the stand-in repository it returns its text unchanged. **To fill in the actual repo:** the real function. |

## 5. Outside this repository

| What | Where it is |
|---|---|
| Authentication, and knowing who the user is. | The organisation's own service. Nothing in this repository checks a user. |
| The logger and the metrics backend. | The organisation's own services; the ones here are stand-ins. |
| The client. | A different code base. `packages/client` and `packages/web` are stand-ins. |
| The replicator that writes the source tables. | Another system. The Board only reacts to its writes. |

## 6. Not verified

These are statements the documents rely on that were not tested when the documents were written
(2026-12-29).

- **The integration tests were not run** during the writing of these documents and skills. The SQL examples
  in the skills were checked as text, not executed.
- **No skill was followed from start to finish by an agent.** Their check scripts were tested against planted
  mistakes; the steps were followed by hand for one made-up column only.
- **Whether the replicator writes in replica mode** is not confirmed. It does not change the design
  (`docs/02-board-database.md` 5.3).
- **No size or duration in these documents was measured at production size.** They are computed from
  constants: 500 eagles a second for the queue, 250 ms for the poll.
