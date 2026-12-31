# Overview

Read this first. It says what the Board is, which parts it is made of, and how one change in the data reaches a
user's screen. Every other document goes deeper into one part named here.

> **Names.** This document was written in the stand-in repository. Every name in `backticks` is a name in the
> code and is translated to the real name when the document moves to the actual repository.
> A line marked **To fill in the actual repo** describes something that exists only there.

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
| Database service | `packages/board-db` | Installs and upgrades the board schema, puts it back on replaced source tables, and runs its three recurring jobs. Connects to the primary database. |
| SQL migrations | `packages/sql-migrations` | Brings a database to the state that a folder of SQL migrations and its configuration file describe. Used by the database service; knows nothing about the Board. |
| Board API service | `packages/service` | Serves the GraphQL API. Reads only, from a read replica. |
| Shared models | `packages/models` | The request and result shapes, with their validation, used by the service and the client. |
| Shared utils | `packages/utils` | Functions used by both the service and the client, such as bringing a query to one normal form. |
| Client and web app | `packages/client`, `packages/web` | Stand-ins for the real client. They exist to run and test the service. **To fill in the actual repo:** the real client. |

There are three *realities* (`opr`, `drl`, `sim`). Each has its own database. One pod of the database service
handles all three. The API service has one database address (`HERD_PG_URL`) and knows nothing about realities.

## 3. How a change reaches the screen

```mermaid
flowchart LR
  A[Replicator writes a source table] --> B[Trigger finds the eagles it affects]
  B --> C{200 eagles or fewer?}
  C -- yes --> D[Flat rows recomputed in the same transaction]
  C -- no, or it failed --> E[Eagles put in the sync queue]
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
4. **Or the eagles are queued.** Three cases go to `board.eagle_sync_queue` instead: a statement that affected
   more than 200 eagles (`board.inline_limit()`), an eagle that another transaction is syncing at that
   moment, and a sync that failed. A failed sync never fails the
   writer's transaction.
5. **The change is logged.** `board.write_eagle_rows` writes a row to `board.change_log` for each flat row it
   inserted, changed or deleted. The row says which eagle, which fields changed, and a list of *keys* that
   tell the API service which queries the change can affect.

Some changes are logged without a sync, because they change what a client shows but not the flat row: a change
to an eagle's detail data (for the entity stream), and a change to a table the filter options are read from.

The flat table is `board.eagle_row`: one row for each eagle with every join already done. Only
`board.write_eagle_rows` writes it; `board.sync_eagle_rows` calls it under a lock for each eagle.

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
   against the fields the query filters, groups or sorts by. A query the change cannot affect does nothing.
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

The board operations and `bankEagleIds` also read `herd.preset` when the selection names presets.

**To fill in the actual repo:** `searchEagleIds` converts text typed in the English keyboard layout to Hebrew
before matching, with `convertToHebrewKeyboard`. In the stand-in repository that function returns the text
unchanged; the actual repository has the real one.

Two things follow from the "Reads" column:

- **Lists come from the flat table, details from the source tables.** A list can therefore be behind a detail
  view for as long as an eagle sits in the sync queue.
- **The entity stream sends versions, not data.** `entityVersionChanges` tells a client that an eagle it
  watches has a new version (an md5 of its data). The client then fetches the eagle with `eaglesByIds`.

Seven operations require `characterType`. It is validated and is part of the shared-query key, and no SQL reads
it. See [decision 003](decisions/003-character-type-is-required-and-unused-in-sql.md).

## 5. The database service in short

At start, for every reality, in this order:

1. **Migrate.** Bring the board schema to the state `sql/migrations.json` describes, and compute the Board again when a migration
   asked for it. A failure ends the process.
2. **Run the jobs.** The queue drain every second, the change-log cleanup every hour, and a rebuild of the
   flat rows in the background when one is requested.

`/liveness` and `/readiness` answer `ok` once every reality was migrated. After that the service counts
the missing triggers and source indexes every minute; it does not look at the flat rows. Its metrics report
those two counts, the state of the queue and the failed runs of the jobs.

Details: `03-board-db.md`.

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
| INT | The integration environment: the one non-production environment that received Board migrations. |
| Primary, replica | The database that accepts writes, and a read-only copy of it. |

## 7. Limits to know about

- **A flat row can stay wrong after two overlapping writes.** When two transactions change both ends of one
  link at the same time, each trigger misses the other's uncommitted row. This was reproduced. A fix was built
  and then removed, because it adds a write to every statement on a parent table and such writers have not
  been shown to exist in production.
- **Replacing the source tables removes the Board's triggers.** About once a month the source tables are
  dropped and replaced. From then on no change reaches the flat table, until a release raises
  `timesApplied` of two migrations in `sql/migrations.json`: its start applies them again, which puts the
  triggers and indexes back, and computes every flat row again (`03-board-db.md` 4.6). While the service runs it reports missing triggers every minute and repairs
  nothing.
- **The first install stops source writes.** The initial build locks the source tables against writes until
  it commits. See [decision 002](decisions/002-initial-build-is-a-migration-that-locks-source-writes.md).

## 8. What to read next

1. `02-board-database.md`: the board schema, the sync function and the triggers.
2. `03-board-db.md`: the database service.
3. `04-board-api-service.md`: the API service.
4. `05-packages.md`: the packages the service and the client share.
5. `06-conventions.md`: the rules new code follows.
6. `07-development.md`: how to build, run and test.
7. `08-not-built.md`: what the Board does not do.
8. `09-operations.md`: what to watch, and where to look when a board is wrong.
9. `10-change-impact.md`: before a change, what reads the thing you change and what happens if the rest
   does not follow.
10. `11-where-the-time-goes.md`: before measuring or speeding anything up, the stages a change passes from
    a source write to the screen, and how each is measured.
11. `12-changing-the-board-sql.md`: before changing anything the Board installs in the database: every
    operation on the migrations, what checks it, and what to do when a start fails.
12. `TO-ANSWER.md`: what these documents cannot answer yet. Temporary: each entry is answered by a test or
    by the owner, written into the right document, and removed.
13. `decisions/`: single decisions that cut across the documents above.
