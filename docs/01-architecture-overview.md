# Architecture overview

Read this first. It says what the Board is, which parts it is made of, and how one change in the data reaches a
user's screen. Every other document goes deeper into one part named here. Section 8 says what to read for the
task you have.

## 1. What the Board is

The Board is a live list of eagles. A user chooses which eagles to see (a *selection*), narrows them with
filters, and groups and sorts them. The list stays current: when the data changes, the user gets the new list
without asking again.

A client opens a GraphQL subscription over a WebSocket. It receives the complete result at once, and the
complete result again each time the result changes.

## 2. The parts

| Part | Where | What it does |
|---|---|---|
| Source tables | schemas `herd` and `zoo` | The data itself. Only the replicator writes them. The Board never writes them. |
| Board schema | schema `board`, installed from `packages/board-db/sql` | One flat row for each eagle, a log of changes, a queue of eagles still to sync, and the triggers and functions that keep them current. |
| Database service | `packages/board-db` | Installs and upgrades the board schema, and runs two recurring jobs and a report of missing triggers. A release of it puts the triggers and indexes back on replaced source tables. Connects to the primary database of each reality. |
| SQL migrations | `packages/sql-migrations` | Brings a database to the state that a folder of SQL migrations and its configuration file describe. Used by the database service; knows nothing about the Board. |
| Board API service | `packages/service` | Serves the GraphQL API. Reads only, from a read replica. |
| Shared models | `packages/models` | The request and result shapes, with their validation, used by the service and the client. |
| Shared utils | `packages/utils` | Functions used by both the service and the client, such as bringing a query to one normal form. |
| Reference client and web app | `packages/client`, `packages/web` | The reference client, which the real client is adapted from, and a small app on top of it. They also serve to run and test the service. |

There are three *realities* (`opr`, `drl`, `sim`). Each has its own database. One pod of the database service
handles all three. The API service has one database address (`HERD_PG_URL`) and knows nothing about realities.

## 3. How a change reaches the screen

```mermaid
flowchart LR
  A[Replicator writes a source table] --> B[Trigger finds the eagles it affects]
  B --> C{200 eagles or fewer?}
  C -- yes --> D[Flat rows recomputed in the same transaction]
  C -- no, or an eagle is locked, or the sync failed --> E[Eagles put in the sync queue]
  E --> F[Database service drains the queue every second]
  F --> D
  D --> G[Change written to the change log]
  G --> H[API service reads the change log every 250 ms]
  H --> I[Only the queries the change affects fetch again]
  I --> J[Changed results sent to the subscribed clients]
```

### In the database

1. **A source table changes.** Fifteen source tables carry Board triggers. Each trigger runs once for a
   statement, after it, and sees all the rows the statement changed.
2. **The trigger finds the affected eagles.** A change to an eagle affects that eagle. A change to another
   table, for example `herd.moose`, affects every eagle that refers to the changed rows. An update that
   changed no column the Board uses affects no eagle.
3. **The flat rows are recomputed.** `board.sync_or_queue_eagles` calls `board.write_eagle_rows` for the
   affected eagles, inside the transaction that made the change. The flat row and the source data therefore
   commit together.
4. **Or the eagles are queued.** In three cases all the affected eagles go to `board.eagle_sync_queue` instead:
   the statement affected more than 200 eagles (`board.inline_limit()`), another transaction is syncing one of
   them at that moment, or their sync failed. A failed sync never fails the writer's transaction.
5. **The change is logged.** `board.write_eagle_rows` writes a row to `board.change_log` for each flat row it
   inserted, changed or deleted. The row says which eagle, which fields changed, and a list of *keys* that
   tell the API service which queries the change can affect.

Some changes are also logged straight by a trigger, because a client shows data that is not read from a flat row: an
eagle's detail data (for the entity stream), the id lists of a preset, the name of a wolf or a hawk that a board
is grouped by, and the tables the filter options are read from (`02-flat-table-sync-and-triggers.md` 5.5).

The flat table is `board.eagle_row`: one row for each eagle with every join already done. Only
`board.write_eagle_rows` writes it. Two transactions never write the same eagle at once: a trigger takes a lock for
each eagle without waiting, and the queue drain waits for it (`board.sync_eagle_rows`).

### In the database service

6. **The queue is drained.** Every second the service calls `board.sync_queued_eagles(500)`, which syncs the
   queued eagles the same way step 3 does. A queued eagle that keeps failing is retried less and less often,
   up to once in five minutes.
7. **The change log is trimmed.** Every hour the service deletes change-log rows older than three hours (a setting).

### In the API service

8. **The change log is polled.** `DatabaseChangeMonitor` reads the new rows of `board.change_log` every
   250 ms. It does not simply remember the last row it saw: a transaction that started early and committed
   late would add rows *before* that point and be missed. It reads from the oldest transaction that was still
   open at the previous poll, and skips the rows it already handed out.
9. **Only affected queries fetch again.** Each running query is registered under the keys it depends on.
   `QueryChangeNotifier` matches the keys of each change against them, and then checks the changed fields
   against the fields the query selects, filters, groups or sorts by. A query the change cannot affect does nothing.
10. **Results are compared before they are sent.** An affected query runs its SQL again. If the result is
    equal to the previous one, nothing is sent.
11. **Equal queries are shared.** Two clients that ask the same question share one `SharedQuery`: one SQL
    query, one result, sent to both. Queries are equal when their normal forms are equal; the key is a sha256
    of that form.

## 4. What the API offers

| Operation | Kind | Reads |
|---|---|---|
| `board` | subscription | `board.eagle_row`; also `herd.wolf` or `herd.hawk` for the group names, when it is grouped by one of them and some are selected |
| `boardCount` | subscription | `board.eagle_row` |
| `boardFilterOptions` | subscription | `board.eagle_row`, `herd.otter`, `herd.wolf`, `herd.hawk`, `herd.boar` |
| `searchEagleIds` | subscription | `board.eagle_row` (it is a board query underneath) |
| `entityVersionChanges` | subscription | source tables |
| `updateEntityVersionSubscriptions` | mutation | nothing; it changes which eagles the stream above watches |
| `eaglesByIds` | query | source tables |
| `eaglePlanningNames` | query | source tables |
| `bankEagleIds` | query | `board.eagle_row` |

The board operations and `bankEagleIds` also read `herd.preset` when the selection names presets. The board
operations here are `board`, `boardCount` and `boardFilterOptions`; `searchEagleIds` selects by eagle ids only.

`searchEagleIds` passes its text through `convertToHebrewKeyboard` before matching. That function is the place
where text typed in the English keyboard layout becomes Hebrew; in this repository it returns the text unchanged.

Two things follow from the "Reads" column:

- **Lists come from the flat table, details from the source tables.** A list can therefore be behind a detail
  view for as long as an eagle sits in the sync queue.
- **The entity stream sends versions, not data.** `entityVersionChanges` tells a client that an eagle it
  watches has a new version (an md5 of its data). The client then fetches the eagle with `eaglesByIds`.

Seven operations require `characterType`: `board`, `boardCount`, `boardFilterOptions`, `searchEagleIds`,
`entityVersionChanges`, `eaglesByIds` and `bankEagleIds`. No SQL reads it. The client sends it on each of them, so
it has no default and nothing is derived from it.

- **In the first four** it is part of the shared-query key: two queries that differ only in it do not share.
- **In the other three** the GraphQL schema requires it and checks its value, and nothing else uses it.

## 5. The database service in short

At start, in this order:

1. **Migrate every reality,** one after another: bring its board schema to the state `sql/migrations.json`
   describes. A failure in one ends the process.
2. **Run the jobs for each reality:** the queue drain every second, and the change-log cleanup every hour.
3. **Report for each reality:** count the missing triggers and source indexes every minute, and log an error
   while there are any.

`/liveness` and `/readiness` answer `ok` once every reality was migrated. The metrics hold the two counts of the
report, the state of the queue, and the failed runs of the jobs and the report.

Details: `03-board-db-migrations-and-jobs.md`.

## 6. Words used in these documents

| Word | Meaning |
|---|---|
| Source tables | The tables in `herd` and `zoo` that hold the data. Written only by the replicator. |
| Replicator | The system that writes the source tables. Not part of this repository. |
| Flat row | A row of `board.eagle_row`: one eagle with all its joined data. |
| Sync | Recomputing the flat rows of some eagles from the source tables. |
| Sync queue | `board.eagle_sync_queue`: eagles whose sync could not be done inside the writer's transaction. |
| Drain | Syncing the eagles in the queue and removing them from it. |
| Change log | `board.change_log`: one row for each change the API service must hear about. |
| Key | A text in a change-log row, such as `eagle:<id>`, that a query can depend on. |
| Selection | The part of a query that says which eagles a board is about, before any filter. |
| Shared query | One running query and its latest result, shared by every client that asked the same question. |
| Reality | One of the three databases: `opr`, `drl`, `sim`. |
| Primary, replica | The database that accepts writes, and a read-only copy of it. |

## 7. Two events to plan for

- **The source tables are replaced, about once a month.** The Board's triggers go with the old tables, so from
  then on no change reaches the flat table. Deploy a release that raises `timesApplied` of the migrations
  `board_source_indexes` and `board_source_triggers` in `sql/migrations.json`. Its start creates the indexes and
  triggers on the new tables and computes every flat row again (`03-board-db-migrations-and-jobs.md` 4.6). A
  restart alone does not do this. Until the release starts, the running service reports the missing triggers
  every minute.
- **The first install stops source writes.** The initial build locks the source tables against writes until
  it commits. See [decision 001](decisions/001-initial-build-locks-source-writes.md).

## 8. Start here: what to read for your task

| You want to | Read |
|---|---|
| Understand the whole design | This document, then `02`, `03` and `04` in order. |
| Add a filter | The skill `add-board-filter`. |
| Add a group or sort option | The skill `add-group-or-sort-option`. |
| Add a GraphQL operation | The skill `add-graphql-operation`, and `04-api-service-shared-live-queries.md`. |
| Show a new value in the eagle details | The skill `add-eagle-detail-field`, and `04-api-service-shared-live-queries.md` section 6. |
| Use a new column of a source table in a board | "A new source column, end to end", below this table. |
| Add a column to the flat row | The skill `add-flat-row-column`, and `02-flat-table-sync-and-triggers.md` section 3. |
| Change anything else the Board installs in the database | `packages/board-db/docs/10-board-sql-migration-procedures.md`, then the skill `change-board-sql`. |
| Change a number, a setting, or a name both services use | `08-change-impact-reference.md`: find the thing, read its row. |
| Find out why a board is wrong or late | `07-monitoring-and-repair.md` section 4. |
| Know what happens when the source tables are replaced | `03-board-db-migrations-and-jobs.md` 4.6, and `07-monitoring-and-repair.md` section 6. |
| Make something faster, or measure it | `09-latency-stages-and-measurement.md`, then `performance/README.md`. |
| Adapt the real client, or see how a client uses the API | `packages/client/README.md`. |
| Build, run and test on your machine | `06-local-build-run-and-test.md`. |
| Know why a choice was made, and what breaks if you change it | `decisions/`, then the section "What the design costs" of `02`, `03` and `04`. |

The skills are in `.opencode/skills`. Each gives every step of one change.

### A new source column, end to end

A column is added to a source table, and a board must filter, group or sort by it, or the eagle details
must show it. This is several changes that depend on each other. Do them in this order.

1. **The column exists in the source table.** The Board does not own the source tables and does not create
   the column. It must be in the table of **every** reality before the release that reads it starts. PostgreSQL
   checks the Board's functions only when they run, so a missing column shows late. A start that computes the
   flat rows from it fails. A start that changes only the trigger function passes, and then every `UPDATE` of
   that table fails in the trigger.
2. **Find out whether any database outside the tests has applied the Board's migrations**
   (`packages/board-db/docs/10-board-sql-migration-procedures.md` section 3). If none has, the existing migration
   files are changed, and the skills below give every step. If one has, the change is a new migration that also
   computes the existing rows again (5.2 of that document); the skills stop and say so.
3. **The flat row gets the column:** the skill `add-flat-row-column`. It covers the source tables of the
   tests, the table, the sync, the changed-fields function, the trigger of the source table and the API
   service's column list, and a test that runs the SQL. Skip this step for a value that only the eagle
   details show.
4. **The board uses the column.** Each is its own skill, and each needs step 3 first:
   - group or sort by it: `add-group-or-sort-option`;
   - filter by it: `add-board-filter`.
5. **The eagle details show it:** the skill `add-eagle-detail-field`. After step 3 the trigger already
   reports a change of the value; without step 3 this skill adds that. Both skills add an entry for the column to
   `packages/service/test/source-triggers/source-changes.ts`: after step 3 it is already there.
6. **Check all of it together:** `npm run typecheck`, `npx vitest run`, `npm run build`, and the
   integration tests on a disposable database (`06-local-build-run-and-test.md` section 6). The first three
   need no database. Only the integration tests run the new SQL.
7. **Deploy in this order:** the database service, then the API service, then the client.
   - The database service first: its start changes the Board's SQL. An API service that does not know the
     column yet ignores it.
   - The API service before the client: the API refuses a request that names an option, a filter or a
     field it does not have.

What goes wrong when a step is missed:

| Missed | What happens |
|---|---|
| The column in the source table of one reality | A start that computes the flat rows fails, and the service comes up in no reality. After a start that changed only the trigger function, every `UPDATE` of that source table fails in the Board's trigger. |
| The comparison in the trigger of the source table | A change of only this column changes nothing on any board until something else changes the eagle, with no error at run time. `npm run typecheck` finds it for a column of `herd.eagle`; the entry in `source-changes.ts` finds it for every source table, when the integration tests run. |
| `board.changed_fields` | A change of only this column is never written to the flat row. No error at run time; `npm run typecheck` finds it. |
| The API service's column list, or the columns an option depends on | Boards that use the column are not fetched again when it changes. No error at run time; `npm run typecheck` finds it. For the filter-options query, cover the column with an integration test (`06-local-build-run-and-test.md` 3.1). |
| The label of a group or sort option in the web app | `npm run build` fails. `npm run typecheck` does not show it. |
| The value in `schema.graphql` | The API refuses every request that uses it. `npm run typecheck` finds a missing filter, group or sort option. |
| The source tables of the tests | The Board cannot be installed on the test database. |

## 9. Every document

1. `02-flat-table-sync-and-triggers.md`: the board schema, the sync function and the triggers.
2. `03-board-db-migrations-and-jobs.md`: the database service.
3. `04-api-service-shared-live-queries.md`: the API service.
4. `05-query-models-and-normalization.md`: the shapes of a query and a result, and the normal form that
   makes two equal queries one, shared by the service and the client.
5. `06-local-build-run-and-test.md`: how to build, run and test.
6. `07-monitoring-and-repair.md`: what to watch, and where to look when a board is wrong.
7. `08-change-impact-reference.md`: before a change, what reads the thing you change and what happens if the rest
   does not follow.
8. `09-latency-stages-and-measurement.md`: before measuring or speeding anything up, the stages a change passes from
   a source write to the screen, and how each is measured.
9. `packages/board-db/docs/10-board-sql-migration-procedures.md`: before changing anything the Board installs in
   the database: every operation on the migrations, what checks it, and what to do when a start fails.
10. `decisions/`: one record for each decision that a change could undo. Each gives the decision, the
    reason, the price, and what breaks if it is changed:
    - `001-initial-build-locks-source-writes.md`
    - `002-flat-rows-are-recomputed-never-patched.md`
    - `003-statement-triggers-sync-inline-or-queue.md`
    - `004-a-failed-sync-never-fails-the-writer.md`
    - `005-api-service-reads-a-replica-and-polls-the-change-log.md`
    - `006-equal-queries-share-one-running-query.md`
    - `007-entity-stream-sends-versions-and-ids-come-by-mutation.md`
    - `008-one-board-db-pod-with-no-leader.md`
    - `009-migrations-are-applied-at-start-from-one-file.md`
    - `010-source-table-replacement-is-repaired-by-a-release.md`
    - `011-eagle-details-stay-in-the-source-tables.md`
11. The `README.md` of a folder:
    - `performance/README.md`: the performance suite, its scenarios and how to run them;
    - `packages/sql-migrations/README.md`: how to install another schema with the same package;
    - `packages/client/README.md` and `packages/web/README.md`: the reference client and its web app.
