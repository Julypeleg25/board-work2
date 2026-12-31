# What is not built

This document lists what the Board does **not** do, so that nobody assumes it does. It is the place to look
before promising a behaviour, and the place to add a line when a gap is found.

Each item says what is missing, what happens today because of it, and where more is written. The items are
sorted by kind, not by importance.

Not listed here: what the design costs by choice (documents `02`, `03` and `04` each have a section "What the design costs"),
and questions that only production can answer (`OPEN_PRODUCTION_QUESTIONS.md`).

## 1. Needed, and not built

### 1.1 Repairing a replacement of the source tables without a release

Built: a release raises `timesApplied` of the migrations `board_source_indexes` and
`board_source_triggers`; its start applies them again, which puts the indexes and triggers back, and
computes every flat row again. While the service runs it reports missing triggers every minute
(`docs/03-board-db.md` 4.6 and section 6).

**Not built:** a repair by the running service, or by a restart alone. From the replacement until that
release is deployed, no change reaches the flat table. This is on purpose (owner, 2026-12-31): what is done
to the source tables is written in a migration and asked for in `sql/migrations.json`, not worked out by
the service from what it finds; and a replacement can come with a new structure that only a new release
knows.

**Not built either:** the replacement itself. The replicator's functions that do it today copy every row
twice under a lock and lose grants; a new one that moves the tables was designed in a conversation with the
owner on 2026-12-31 and is not written.

### 1.2 A migration that changes the flat row in a database that has applied the migrations

Built: the two ways to give existing rows a new value. A migration adds a row to
`board.rebuild_request`; with `blocks_source_writes` true the next start computes every row in one
transaction, with it false the rebuild job does it in the background (`docs/03-board-db.md` 4.6 and
section 5).

**Not built:** such a migration itself. No database outside the tests has applied the migrations, so every
change is made in the existing files (`docs/12-changing-the-board-sql.md` section 4). The skill `add-flat-row-column` stops when a database has applied them.

### 1.3 A regular measurement of flat rows that are wrong

Nothing counts the flat rows that differ from what the sync would compute, and neither service compares a
flat row with its source. `CALL board.rebuild()` corrects such rows and returns no count of them.

**Today:** a flat row that is wrong, for instance after the overlap of 2.1, is found only if someone compares
it with the source rows by hand (`docs/09-operations.md` section 4, step 4).

### 1.4 Limits on what one client can ask for

There is no limit on the number of subscriptions on a socket, on the number of eagles a socket watches, or on
the length of an id list in a request. The service sets no size limit on a WebSocket message either, on purpose; an HTTP request body is limited to 16 MiB. The
one limit on a result is `HERD_BOARD_RESULT_LIMIT`, on the eagles in a board result.

**Today:** one client can open any number of live queries, each of which the service runs again on a matching
change.

### 1.5 Checks that are not part of the build

Nothing in the build checks the migration folders: that a folder was not changed after it was applied
somewhere, or that the number of triggers is the expected one. A changed folder is the costly one: a database that already applied it never gets the change.

What exists:

- At its start the database service refuses a `sql/migrations.json` that does not list every folder once, in
  order.
- An integration test (`board-migrations.integration.spec.ts`) asserts the number of triggers. It needs a
  database, so it is not part of `npm run typecheck`.
- Nothing checks that an applied migration was not changed. The skill `change-board-sql` stops and asks
  when a database outside the tests has applied the migrations.

The other list checks run in `npm run typecheck` (`check:api-lists`): a filter in every place, the API enums
against the models, and the operations against the resolvers.

## 2. Built, then removed

### 2.1 The fix for two overlapping writes

When two transactions change both ends of one link at the same time, each trigger misses the other's
uncommitted row, and a flat row can stay wrong. A fix was built and then removed: it
adds a write to every statement on a parent table, and writers that overlap this way have not been shown to
exist in production.

**Today:** the case is possible, and nothing counts how often it happens (1.3).

**More:** `docs/02-board-database.md` section 4.2.

## 3. Decided against, or left for later

These are choices, not gaps. Each is listed so that a proposal to add it starts from the record.

| Not done | Status | Where |
|---|---|---|
| Sending only what changed between two board results. | Not built: a larger and more complex design. A possible later change. | `docs/04-board-api-service.md` 5.3 |
| A different shape for the board result. | It matches the original service. May be looked into later if another shape proves better. | `docs/05-packages.md` 2.5 |
| Passing the watched ids when the entity stream is opened. | Decided against; a mutation changes the list instead. | `docs/04-board-api-service.md` 6.2 |
| Two entity streams on one socket. | Not supported: opening a second closes the first. | `docs/04-board-api-service.md` 6.2 |
| Notifications from the database instead of polling. | Not possible on a read replica. | `docs/04-board-api-service.md` 3.1 |
| The initial build as a background job without locks. | Decided against. | `docs/decisions/002-...` |
| Several pods of the database service with a leader. | Decided against; it runs as one pod. | `docs/03-board-db.md` section 7 |
| Waking the queue drain by a notification. | Not chosen. The drain runs on its interval. | The interval: `docs/03-board-db.md` section 5 |
| An index for each sort option. | None exists. A sort orders the matching rows in memory. | `1796256000013_board_finish_build` |

## 4. Present, and doing nothing

| What | State |
|---|---|
| `characterType` | Required on the operations that take it, and read by no query. Kept only to match the original. It is expected to be removed in the actual repo unless it turns out to be required. `docs/decisions/003-...` |
| `convertToHebrewKeyboard` | In the stand-in repository it returns its text unchanged. **To fill in the actual repo:** the real function. |

## 5. Outside this repository

| What | Where it is |
|---|---|
| Authentication, and knowing who the user is. | The organisation's own service. Nothing in this repository checks a user. |
| The logger and the metrics backend. | The organisation's own services; the ones here are stand-ins. |
| The client. | A different code base. `packages/client` and `packages/web` are stand-ins. |
| The replicator that writes the source tables. | Another system. The Board only reacts to its writes. |
