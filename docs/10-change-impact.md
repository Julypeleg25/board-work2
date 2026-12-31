# If you change this, what happens

This document is for the moment before a change. Find the thing you want to change; the row says what reads
it, what must change with it, and what happens if it does not.

It was written from the code. It states effects that follow from the code. It gives **no measured numbers**:
nothing here was timed on production data. Where an effect depends on load, the row says so.

For five common changes there is a skill that gives every step: a filter, a group or sort option, a GraphQL
operation, a flat-row column, and any change to the Board's SQL (`.opencode/skills`). Use the skill; this
document covers what the skills do not.

## 1. Things the two services must agree on

The database service installs the `board` schema. The API service reads it. Nothing but these lists ties
them together, and the two are deployed separately. **A change on one side without the other is not caught
by the compiler.**

| What | Database side | API service side | If they differ |
|---|---|---|---|
| Columns of `board.eagle_row` | The migration `board_tables`, and later migrations | `EAGLE_BOARD_ROW_COLUMN` | `npm run typecheck` fails (the metadata check). A removed column that a deployed service still selects fails every board query of that service. |
| Names in `changed_fields` | `board.changed_fields` writes column names as text | Compared with `EAGLE_BOARD_ROW_COLUMN` values | A column missing from `board.changed_fields`: a change to it alone is never logged, and boards that use it stay old with no error. The metadata check catches a missing comparison. |
| Columns of `board.change_log` | The migration `board_tables` | `fetch-change-log.ts` selects `sequence`, `kind`, `eagle_id`, `keys`, `impact`, `changed_fields`, and filters on `transaction_id` | Every poll fails. `/readiness` turns 503 and no board is updated. |
| `kind` values `0`, `1`, `2` | Written as numbers in the triggers and the sync | `CHANGE_KIND` | A kind the service does not know is matched to no query: the change is dropped silently. |
| `impact` bits `1`, `2`, `4` | Written as numbers | `QUERY_IMPACT` | A change reaches the wrong listeners, or none. Silent. |
| Key prefixes `fox:`, `owl:`, `boar:`, `wolf:`, `hawk:`, `elephant:`, `eagle:`, `preset:` | `board.selection_keys`, and the trigger functions | `EAGLE_SELECTION_KEY_PREFIX` | A query that selected by that kind never hears of a change to it. Silent. The database also writes `otter:` keys; the service ignores them today. |
| The keys `entities:*` and `options:*` | `entities:*` is written at the end of every rebuild (`board.rebuild`, `board.rebuild_next_eagles`, and `board.rebuild_blocking_source_writes` when it restores); the initial build writes nothing to the change log. `options:*` is written by `board.on_otter_change` | `ALL_ENTITIES_KEY`, `ALL_FILTER_OPTIONS_KEY` | After a rebuild, clients are not told to fetch their watched eagles again; filter options are not refreshed. Silent. |
| Functions the database service calls | `board.sync_queued_eagles(integer)`, `board.delete_expired_change_log_rows(integer, interval)`, `board.rebuild_next_eagles(integer)` | The three statements in `createBoardJobs` | A changed signature: the job fails every run. It is logged, and `board_db_job_failures_total` rises. |
| The function the database service calls at start | `board.restore_on_source_tables(integer)` | `BOARD_RESTORE_STATEMENT` in `board-migrations.constants.ts` | A changed signature: every start fails with `Board restore on the source tables failed`. |
| The functions the source tables report calls | `board.missing_source_triggers()`, `board.missing_source_indexes()` | `MISSING_SOURCE_OBJECTS_STATEMENT` in `source-tables-report.constants.ts` | A changed name or column: the report fails every minute. It is logged and counted under the job `source tables report`, and the two metrics stop moving. |
| The columns `failed_attempts` and `created_at` of `board.eagle_sync_queue` | The migration `board_tables` | `SYNC_QUEUE_STATE_STATEMENT` in `board-jobs.constants.ts`, read after every drain | A renamed column: the queue drain is counted as failed every run although it synced, and the three queue metrics stop moving. |
| The trigger count | `board.expected_source_triggers()` in the migration `board_source_triggers`, three triggers each | Only the test `board-migrations.integration.spec.ts`, which expects 57 | The test fails. The service does not read the count. |
| The values of `queue_reason` | Plain text with no `CHECK`. The three in use are written in `board.sync_or_queue_eagles` and listed in the column's comment in `board_tables` | Not read by the service | Nothing fails. A new reason is a new text value; add it to the comment. |

**Order of deployment.** Adding is safe in either order: a new column, key or kind that the other side does
not know is ignored. Removing or renaming is not: deploy the side that stops reading first, then the side
that stops writing.

## 2. Numbers

### 2.1 The database side

| Number | Where | Larger | Smaller |
|---|---|---|---|
| Inline limit, 200 | `board.inline_limit()`; the setting `board.inline_limit` overrides it. The trigger reads it in the **writer's** session, so it must be set for the role or database the replicator connects with; setting it on the database service's connection changes nothing. It counts eagles affected by one statement, not rows. | More statements sync inside the writer's transaction: the writer's statement takes longer and holds more per-eagle locks until it commits. | More statements go through the queue: their boards are behind by about a second more. At 0 every change is queued. |
| Queue chunk, 500 | `SYNC_QUEUE_DRAIN_MAX_ROWS` | Each drain call is one longer transaction holding more locks. One failing eagle makes the whole chunk be retried one eagle at a time. | More calls for the same work. A call that handles a full chunk is followed at once by the next, so a backlog is still worked through without waiting. |
| Drain interval, 1 s | `SYNC_QUEUE_DRAIN_INTERVAL_MS` | A queued eagle waits longer before its row is current. | More empty calls on the primary. |
| Retry delay, 2 s doubled for each failed attempt, at most 5 minutes | Written in `board.defer_queue_rows`; there is no setting | A row that failed for a passing reason stays wrong longer. | A row that always fails is retried more often, and logs a warning each time. |
| Change-log retention, 3 hours | `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` of the database service, in milliseconds, at least one hour. The service passes it to `board.delete_expired_change_log_rows` on every call. The SQL function's own default, 1 day, applies only to someone who calls it by hand with one argument. | The table is larger. | See below. |
| Cleanup limit and interval, 10,000 and 1 hour | `CHANGE_LOG_CLEANUP_MAX_ROWS`, `CHANGE_LOG_CLEANUP_INTERVAL_MS` | Fewer, larger deletes. | More, smaller deletes. A full run is followed at once by the next. |
| Connections for each reality, 2 | `MAX_CONNECTIONS` | More connections taken from the primary. | Below 2, the three jobs and the report wait for each other more than they do now. |
| Rebuild step and interval, 500 eagles and 10 seconds | `REBUILD_MAX_ROWS`, `REBUILD_INTERVAL_MS` | A larger step is one longer transaction holding more per-eagle locks; a write to one of its eagles goes to the queue meanwhile. A longer interval delays the start of a requested rebuild and its last steps (the last partial chunk, the leftover rows, the closing of the request each wait one interval); a full step is followed at once by the next. | More steps for the same work; with no open request, more empty reads. |
| Source tables report, every minute | `SOURCE_TABLES_REPORT_INTERVAL_MS` | Lost triggers are reported later. | More reads of the catalog on the primary. |
| Migration lock timeout, 30 seconds | `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` of the database service, in milliseconds. The service sets it as `lock_timeout` on the migration transaction; no SQL file sets it. | A migration waits longer behind a source transaction that holds a table, and every new write to that table waits behind the migration for as long. | A migration fails sooner on a busy table. The process ends and the pod's restart is the retry. |
| Build chunk, 500 eagles | `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` of the database service. The service sets it as `board.eagles_per_build_chunk` on the migration transaction, and `board_initial_build` reads it. Every size gives the same flat rows (compared at eight sizes from 100 to 200,000). | Fewer, larger statements. Measured through the service at 200,000 generated eagles on a developer machine (2026-12-31): the whole install took 57 to 64 seconds at 5,000 and 61 to 73 at 500, which is no more than equal runs differ from each other. With few wolves (400, at 20,000 eagles) a chunk of 1,000 or more was seven times faster in a hand-run copy of the build, because the planner then used the index on the wolf's list. | More statements for the same work. At 100 the build was about half again slower in a hand-run copy. |
**How short can the retention be?** The boards depend on it. After a gap in polling shorter than 10 seconds the API service does
**not** fetch everything again: it keeps its cursor and reads the change log from where it stopped, and only
the queries those rows affect are fetched (`docs/04-board-api-service.md` 3.4). A change-log row that the
cleanup deleted before a pod read it is a change that pod never hears of: the boards it affects stay old,
with no error, until something else changes them.

So the retention must be longer than the sum of three things: the longest gap in polling that a pod bridges
from the log, the delay of the replica, and the longest transaction the replicator holds open (a
row's age is counted from the moment it was written, which is before its transaction commits). None of the three was
measured; they are in `docs/TO-ANSWER.md`. The owner set three hours on 2026-12-29 as a value "for now",
with the setting so that it can be changed without a code change. A pod that restarts is not affected: it starts with no result and
fetches everything.

The first of the three is bounded by the code: once 10 seconds have passed since the last successful poll the
pod closes its sockets, drops its change-log cursor, marks every shared query out of date and requests every
watched version again (`docs/04-board-api-service.md` 3.4). A longer outage therefore loses
nothing. What remains is the 10 seconds, plus the one poll that is running when they pass. The other two
numbers are not known.

### 2.2 The API service side

| Number | Where | Larger | Smaller |
|---|---|---|---|
| Poll interval, 250 ms | `POLL_INTERVAL_MS` | Every change is seen later by up to that much. | More polls: each is two statements on the replica, from every pod, also when nothing changed. |
| Polling outage delay, 10 s | `POLLING_OUTAGE_DELAY_MS` | Clients sit longer on results that do not change before they are sent to another pod. The change-log retention must cover this time. | A brief failure of the replica disconnects every client of the pod, and each reconnects and fetches everything again: a burst of load at the moment the database is already in trouble. |
| Close code for that, 1013 | `TRY_AGAIN_LATER_CLOSE_CODE` | Not a size. The `graphql-ws` client reconnects after this code and gives up after some others, so another code can leave the clients disconnected. | |
| Poll statement timeout, 5 s | `CHANGE_MONITOR_STATEMENT_TIMEOUT_MS` | A stuck poll is noticed later. | A slow replica makes polls fail; each failure turns the pod not ready and stops fetching until the next success. |
| Retry after a failed fetch or poll, 1 s | `FAILED_FETCH_RETRY_DELAY_MS` | Recovery is slower. | A database that is down is asked more often. |
| Read pool, 8 | `HERD_PG_MAX_CONNECTIONS` | More fetches run at once on the replica. Multiply by the number of pods. | Fetches wait for a connection (`eagles_bff_pending_read_acquisitions`); a wait longer than `HERD_PG_ACQUIRE_TIMEOUT_MS` fails the fetch, which is then retried. |
| Statement timeout, 30 s | `HERD_PG_STATEMENT_TIMEOUT_MS` | A runaway query holds a connection longer. | A board whose query takes longer than this never gets a result: the fetch fails and is retried every second, each time running the query to the timeout. |
| Board result limit, 10,000 | `HERD_BOARD_RESULT_LIMIT` | Larger results are built, compared and sent on every change. | Boards above the limit show fewer eagles; `total` still says how many match. |
| HTTP body limit, 16 MiB | `MAX_REQUEST_SIZE_BYTES` | Only HTTP requests are affected. WebSocket messages have no limit set by the service. | A query sent over HTTP with a large id list is refused. |

## 3. How many run

| Change | What happens |
|---|---|
| More API service pods | Supported. Each pod polls on its own and keeps its own shared queries; pods share nothing. The cost is one more poll loop and up to one more read pool on the replica. A client must send its entity stream and its watch-list mutation on the same socket, so they reach the same pod. |
| A second database service pod | Not designed for; the owner decided on one pod. The drain and the cleanup take rows with `SKIP LOCKED`, so two pods would not corrupt data. Two pods that start a first install or a revert at the same moment are not coordinated (`docs/03-board-db.md` 4.3). The metrics would be reported twice, and nothing was tested with two. |
| A new reality | A new entry in `REALITIES` and a new address variable. The realities are migrated one after another at start, so the first install of a new one delays the others' maintenance until its build ends. |

## 4. The triggers and the sync

| Change | What happens |
|---|---|
| A trigger on a new source table | A new trigger function, an installation, and the trigger count in every place (section 1). The initial build locks the 11 tables the flat row is computed from, not all 15 that have a Board trigger: add the new table to that lock only if the flat row reads it. Use the skill `change-board-sql`. |
| A source column is renamed or dropped by its owner | The trigger function that reads it fails. That is **not** caught: the comparison runs outside the guarded part, so the replicator's statement fails. See `docs/02-board-database.md` 5.4. |
| A source table is dropped and created again | Its triggers go with it. No change to it reaches the flat table until a release raises `timesApplied` of `board_source_indexes` and `board_source_triggers` in `sql/migrations.json`: its start applies both again and computes every flat row again (`docs/03-board-db.md` 4.6). A restart alone changes nothing; the source tables report shows the missing triggers every minute. |
| The `INSERT INTO board.rebuild_request` at the end of `board_source_triggers/up.sql` is removed | Applying the migration again, after a replacement, puts the triggers back and computes nothing. The flat rows keep the data of the old tables. No error. |
| `timesApplied` of only one of the two migrations is raised after a replacement | Only the triggers raised: lookups whose index went with the old tables stay without one, and syncs are slow. Only the indexes raised: the triggers stay missing and nothing is computed again. The source tables report shows either. |
| The `ANALYZE` and `gin_clean_pending_list` step of `board.restore_on_source_tables` is removed | The restore after a replacement runs on tables without statistics and on GIN indexes with full pending lists. Measured at 200,000 generated eagles: more than six minutes instead of 54 seconds, with source writes waiting the whole time. |
| A list in `board.rebuild_blocking_source_writes` is not extended when the flat row reads a new source table | The initial build and the restore compute rows while that table can still be written, so a row can be computed from data that changes before the commit and stay wrong. |
| A trigger function no longer compares a column | A statement that changes only that column syncs nothing. The flat row stays old until something else changes the eagle. No error. The metadata check covers this for columns of `herd.eagle` only. |
| Removing the per-eagle lock in `board.sync_eagle_rows` | Two transactions that change the same eagle can each compute the row from data the other has not committed, and the later write can be the older picture. The row stays wrong until the eagle changes again. `docs/02-board-database.md` 4. |
| Reading before taking the lock | The same fault. The lock must come first, so that the read sees what the transaction it waited for committed. |
| A writer under a stricter isolation level than `READ COMMITTED` | The sync refuses to run; the trigger catches that and queues the eagles. They are synced by the drain about a second later. No write fails. |
| Row-level triggers in place of statement-level ones | A statement that changes many rows would sync once for each row. The inline limit, which counts the eagles of one statement, would no longer protect a large statement. |
| Not catching a failed sync | A fault in the Board's own code would fail the replicator's statement. |
| A flat-row column is renamed or dropped, and one SQL place is missed | When the missed place is `board.write_eagle_rows`, whose statement is built as text, the migration succeeds. (A missed `board.changed_fields` or a missed index fails the migration, and so the start, at once.) Every sync then fails on the missing column; the trigger catches that, so writers are not failed, and every changed eagle goes to the queue as `sync_failed` and stays there. Boards stop changing. You see it as a queue that only grows and warnings in the database log, not as an error. The places: the table, `board.changed_fields`, `board.write_eagle_rows`, and the indexes of `board_finish_build` that name the column. There is no skill for this change. |
| The API service meets a name in `changed_fields` it does not know | It matches no query, so nothing is fetched for that column. This is what makes adding a column safe before the service knows it, and what makes a renamed column silent. |
| The text of a change-log key, or a `kind` or `impact` number, is changed | Rows in the old form stay in the log for the retention, and a service that polls reads them. Both forms must be understood until the old rows are gone. |
| An existing migration file is edited | A database that already applied it never gets the change, and a new database gets a different schema from the old ones. Nothing finds it: `docs/03-board-db.md` 4.1. |

## 5. The API service's design

| Change | What happens |
|---|---|
| A statement reads a flat-row column that its dependencies do not declare | A change to that column alone does not fetch the query again. The board stays old with no error. `npm run typecheck` catches it for the board, count and search statements. |
| A statement reads a table other than `board.eagle_row` | Changes to that table are matched to the query only if a trigger logs them with a key the query listens to. Otherwise the result goes stale silently. This is why a live subscription on another table is a design task (`add-graphql-operation`, step 0). |
| The normal form of a query changes | Queries that were equal may stop sharing, which costs fetches, or queries that differ may start sharing a result, which is wrong. Both are silent. |
| Reading the change log by `sequence` in place of `transaction_id` | Rows become visible in commit order, not in insert order. A transaction that commits late would have a lower sequence than rows already read, and its changes would be skipped. |
| Fetching in parallel when a query is marked out of date during a fetch | An older result could arrive after a newer one and be sent last. Today the query fetches once more after the running fetch ends. |
| Polling in place of notifications | Not a free choice: `LISTEN` does not work on a replica. Moving the service to the primary would allow it and would put the read load there. |
| Sending only the difference between two results | Not built. The whole result is compared and sent again. `docs/04-board-api-service.md` 5.3. |
| The closing of sockets on a polling outage is removed | The clients of a pod that cannot poll stay on results that no longer change, with nothing telling them. |
| The invalidation of all queries or the dropping of the cursor on a polling outage is removed | A pod that could not poll for longer than the change-log retention comes back with boards that miss changes, and no error. The retention must then cover the longest outage a running pod can have, which nothing bounds. |
| The order of shutdown steps | The shutdown signal must come first: it cancels running reads and ends the poll loop. The pools close last, after the loops have ended, or a running read fails on a closed pool. |
| `characterType` gets a default, or SQL starts to read it | It is part of the shared-query key and of no SQL today. `docs/decisions/003-...` says what was decided and why not to change it alone. |

## 6. Names that other systems read

| Name | Read by | If it changes |
|---|---|---|
| Metric names and labels | Dashboards and alerts, in the actual repo | They stop matching, silently. |
| The `kind` label values (`board`, `count`, `filter_options`, `eagle_search`) | The same | The same. A new kind adds a label value. |
| GraphQL operation, field and enum names | Every client, and saved boards that hold filter and option values | A client that sends the old name is refused. |
| `/liveness`, `/readiness`, `/metrics`, `/graphql` | The platform's probes and scrapers | Probes fail and the pod is restarted or taken out. |
| Environment variable names | The deployment | The service does not start: the configuration is validated at start. |

## 7. Not covered here

- What a change costs in time or memory under production load. Nothing was measured.
- The real client, the real logger, metrics and authentication of the actual repo.
- Changes to the stand-in packages `packages/client` and `packages/web`.
