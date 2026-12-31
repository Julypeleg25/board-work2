# Change impact: if you change this, what happens

This document is for the moment before a change. Find the thing you want to change; the row says what reads
it, what must change with it, and what happens if it does not.

It states the effects that follow from the code. It gives **no timings**. Where an effect depends on load,
the row says so.

For six common changes there is a skill that gives every step: a filter, a group or sort option, a GraphQL
operation, a flat-row column, a detail field of an eagle, and any change to the Board's SQL
(`.opencode/skills`). Use the skill; this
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
| Key prefixes `fox:`, `owl:`, `boar:`, `wolf:`, `hawk:`, `elephant:`, `eagle:`, `preset:` | `board.selection_keys`, and the trigger functions | `EAGLE_SELECTION_KEY_PREFIX` | A query that selected by that kind never hears of a change to it. Silent. The database also writes `otter:` keys; the service ignores them. |
| The keys `entities:*` and `options:*` | `entities:*` is written at the end of every rebuild (`board.rebuild`, and `board.rebuild_blocking_source_writes` when the flat table already held rows); the first build writes nothing to the change log. `options:*` is written by `board.on_otter_change`. The options that come from the wolf and boar tables are not reported by it: `board.on_filter_option_source_change` writes the keys `wolf:<id>` and `boar:<id>`, and `hawk:<id>` for each hawk a wolf lists, with the impact 4 | `ALL_ENTITIES_KEY`, `ALL_FILTER_OPTIONS_KEY` | After a rebuild, clients are not told to fetch their watched eagles again; filter options are not refreshed. Silent. |
| Functions the database service calls | `board.sync_queued_eagles(integer)`, `board.delete_expired_change_log_rows(integer, interval)` | The two statements in `createBoardJobs` | A changed signature: the job fails every run. It is logged, and `board_db_job_failures_total` rises. |
| The functions the source tables report calls | `board.missing_source_triggers()`, `board.missing_source_indexes()` | `MISSING_SOURCE_OBJECTS_STATEMENT` in `source-tables-report.constants.ts` | A changed name or column: the report fails every minute. It is logged and counted under the job `source tables report`, and the two metrics stop moving. |
| The columns `failed_attempts` and `created_at` of `board.eagle_sync_queue` | The migration `board_tables` | `SYNC_QUEUE_STATE_STATEMENT` in `board-jobs.constants.ts`, read after every drain | A renamed column: the queue drain is counted as failed every run although it synced, and the three queue metrics stop moving. |
| The trigger count | `board.expected_source_triggers()` in the migration `board_source_index_and_trigger_lists`, three triggers each | Only the test `board-migrations.integration.spec.ts`, which expects the number in three forms (57, 54 and 60) | The test fails. The service does not read the count. Every number the tests hold, the count of migrations included, is listed in `packages/board-db/docs/10-board-sql-migration-procedures.md` section 11. |
| The values of `queue_reason` | Plain text with no `CHECK`. The three in use are written in `board.sync_or_queue_eagles` and listed in the column's comment in `board_tables` | Not read by the service | Nothing fails. A new reason is a new text value; add it to the comment. |

**Order of deployment.** Adding is safe in either order: a new column, key or kind that the other side does
not know is ignored. Removing or renaming is not. A removed column of the flat row is deployed API service first, then the
database service; a renamed one is one release with a short gap. The steps are in
`packages/board-db/docs/10-board-sql-migration-procedures.md` 5.6 and 5.7.

## 2. Numbers

### 2.1 The database side

| Number | Where | Larger | Smaller |
|---|---|---|---|
| Inline limit, 200 | `board.inline_limit()`, or the setting `board.inline_limit` (note 1) | More statements sync inside the writer's transaction: the writer's statement takes longer and holds more per-eagle locks until it commits. | More statements go through the queue: their boards are behind by about a second more. At 0 every change is queued. |
| Queue chunk, 500 | `SYNC_QUEUE_DRAIN_MAX_ROWS` | Each drain call is one longer transaction holding more locks. One failing eagle makes the whole chunk be retried one eagle at a time. | More calls for the same work. A call that handles a full chunk is followed at once by the next, so a backlog is still worked through without waiting. |
| Drain interval, 1 s | `SYNC_QUEUE_DRAIN_INTERVAL_MS` | A queued eagle waits longer before its row is current. | More empty calls on the primary. |
| Retry delay, 2 s doubled for each failed attempt, at most 5 minutes | Written in `board.defer_queue_rows`; there is no setting | A row that failed for a passing reason stays wrong longer. | A row that always fails is retried more often, and logs a warning each time. |
| Change-log retention, 3 hours | `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS`, at least one hour (note 2) | The table is larger. | Boards can miss changes: "How short can the retention be?" below. |
| Cleanup limit and interval, 10,000 and 1 hour | `CHANGE_LOG_CLEANUP_MAX_ROWS`, `CHANGE_LOG_CLEANUP_INTERVAL_MS` | Fewer, larger deletes. | More, smaller deletes. A full run is followed at once by the next. |
| Connections for each reality, 2 | `MAX_CONNECTIONS` | More connections taken from the primary. | Below 2, the two jobs and the report wait for each other more than they do now. |
| Source tables report, every minute | `SOURCE_TABLES_REPORT_INTERVAL_MS` | Lost triggers are reported later. | More reads of the catalog on the primary. |
| Migration lock timeout, 30 seconds | `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` (note 3) | A migration waits longer behind a source transaction that holds a table, and every new write to that table waits behind the migration for as long. | A migration fails sooner on a busy table. The process ends and the pod's restart is the retry. |
| Build chunk, 500 eagles | `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` (note 3) | Fewer, larger statements. | More statements for the same work. |

Notes to the table:

1. **The inline limit is read in the writer's session.** The trigger reads it there, so the setting must be
   set for the role or the database the replicator connects with. Setting it on the database service's
   connection changes nothing. It counts the eagles one statement affects, not the rows.
2. **The retention is passed by the service** to `board.delete_expired_change_log_rows` on every call, in
   milliseconds. The SQL function's own default, 1 day, applies only to someone who calls it by hand with
   one argument.
3. **The lock timeout and the build chunk are set by the service on the migration transaction,** as
   `lock_timeout` and `board.eagles_per_build_chunk`. No SQL file sets them, and `board_source_triggers`
   reads the chunk. Every chunk size gives the same flat rows. The size changes only the time.

**How short can the retention be?** The boards depend on it. After a gap in polling shorter than 10
seconds the API service does **not** fetch everything again. It keeps its cursor and reads the change log
from where it stopped, and only the queries those rows affect are fetched
(`docs/04-api-service-shared-live-queries.md` 3.4).

A change-log row that the cleanup deleted before a pod read it is a change that pod never hears of. The
boards it affects stay old, with no error, until something else changes them.

So the retention must be longer than the sum of three things:

1. The longest gap in polling that a pod bridges from the log.
2. The delay of the replica.
3. The longest transaction the replicator holds open. A row's age is counted from the moment it was
   written, which is before its transaction commits.

The default is three hours. It is a setting, so it can be changed without a code change. A pod that restarts is not affected: it starts with no result and fetches everything.

The first of the three is bounded by the code. Once 10 seconds have passed since the last successful poll,
the pod closes its sockets, drops its change-log cursor, marks every shared query out of date and requests
every watched version again (`docs/04-api-service-shared-live-queries.md` 3.4). A longer outage therefore loses nothing.
What remains is the 10 seconds, plus the one poll that is running when they pass.

The other two depend on the replica and on the replicator, not on this code.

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
| A second database service pod | Not designed for: the service runs as one pod by decision. The drain and the cleanup take rows with `SKIP LOCKED`, so two pods would not corrupt data. Two pods that start at the same moment are not coordinated by the service: the second waits or fails its start, and changes nothing (`docs/03-board-db-migrations-and-jobs.md` 4.3). The metrics would be reported twice. |
| A new reality | Three places in `packages/board-db`: a new entry in `REALITIES`, its address variable in `boardDbEnvironmentSchema`, and its entry in `urlByReality` of `loadBoardDbConfig`. The realities are migrated one after another at start, so the first install of a new one delays the others' maintenance until its build ends. |

## 4. The triggers and the sync

| Change | What happens |
|---|---|
| A trigger on a new source table | A new migration with the trigger function and a new row in `board.expected_source_triggers()`, and the trigger count in every place (section 1). The steps are in `packages/board-db/docs/10-board-sql-migration-procedures.md` 5.3; for a table the flat row reads, agree with the owner first on how the sync joins it (5.8 there). The initial build locks the 11 tables the flat row is computed from, not all 15 that have a Board trigger: add the new table to that lock only if the flat row reads it. Use the skill `change-board-sql`. |
| A source column is renamed or dropped by its owner | The trigger function that reads it fails. That is **not** caught: the comparison runs outside the guarded part, so the replicator's statement fails. See `docs/02-flat-table-sync-and-triggers.md` 5.4. |
| A source table is dropped and created again | Its triggers go with it. No change to it reaches the flat table until a release raises `timesApplied` of `board_source_indexes` and `board_source_triggers` in `sql/migrations.json`: its start applies both again and computes every flat row again (`docs/03-board-db-migrations-and-jobs.md` 4.6). A restart alone changes nothing; the source tables report shows the missing triggers every minute. |
| The rebuild at the end of `board_source_triggers/up.sql` is removed | A new database gets an empty flat table. Applying the migration again, after a replacement, puts the triggers back and computes nothing: the flat rows keep the data of the old tables. No error. |
| `timesApplied` of only one of the two migrations is raised after a replacement | Only the triggers raised: lookups whose index went with the old tables stay without one, and syncs are slow. Only the indexes raised: the triggers stay missing and nothing is computed again. The source tables report shows either. |
| The `ANALYZE` and `gin_clean_pending_list` step of `board_source_triggers/up.sql` is removed | The rebuild after a replacement runs on tables without statistics and on GIN indexes with full pending lists. The restore then takes many times longer, with source writes waiting the whole time. |
| A list in `board.rebuild_blocking_source_writes` is not extended when the flat row reads a new source table | The build and the rebuild after a replacement compute rows while that table can still be written, so a row can be computed from data that changes before the commit and stay wrong. |
| A trigger function no longer compares a column | A statement that changes only that column syncs nothing. The flat row stays old until something else changes the eagle. No error. For `herd.eagle` the metadata check fails; for every table, `packages/service/test/source-triggers` fails. |
| Removing the per-eagle lock in `board.sync_eagle_rows` | Two transactions that change the same eagle can each compute the row from data the other has not committed, and the later write can be the older picture. The row stays wrong until the eagle changes again. `docs/02-flat-table-sync-and-triggers.md` 4. |
| Reading before taking the lock | The same fault. The lock must come first, so that the read sees what the transaction it waited for committed. |
| A writer under a stricter isolation level than `READ COMMITTED` | The sync refuses to run; the trigger catches that and queues the eagles. They are synced by the drain about a second later. No write fails. |
| Row-level triggers in place of statement-level ones | A statement that changes many rows would sync once for each row. The inline limit, which counts the eagles of one statement, would no longer protect a large statement. |
| Not catching a failed sync | A fault in the Board's own code would fail the replicator's statement. |
| A flat-row column is renamed or dropped, and one SQL place is missed | It depends on the place: see below the table. |
| The API service meets a name in `changed_fields` it does not know | It matches no query, so nothing is fetched for that column. This is what makes adding a column safe before the service knows it, and what makes a renamed column silent. |
| The text of a change-log key, or a `kind` or `impact` number, is changed | Rows in the old form stay in the log for the retention, and a service that polls reads them. Both forms must be understood until the old rows are gone. |
| An existing migration file is edited | A database that already applied it never gets the change, and a new database gets a different schema from the old ones. See `docs/03-board-db-migrations-and-jobs.md` 4.1. |

**A flat-row column renamed or dropped, with one SQL place missed.** The places are the table,
`board.changed_fields`, `board.write_eagle_rows`, and the indexes of `board_finish_build` that name the
column. The steps of both changes are in `packages/board-db/docs/10-board-sql-migration-procedures.md` 5.6
and 5.7; there is no skill. What happens depends on the place that was missed:

- **`board.changed_fields`:** the migration fails, and so the start, at once.
- **An index:** nothing fails. PostgreSQL drops an index together with its column, and renames it with
  its column. Only the `down.sql` of a drop can miss it: the column comes back without its index, and
  board queries that filter by it scan the table.
- **`board.write_eagle_rows`:** its statement is built as text, so the migration succeeds. Every sync
  then fails on the missing column. The trigger catches that, so writers are not failed, and every changed
  eagle goes to the queue as `sync_failed` and stays there. Boards stop changing. You see it as a queue
  that only grows and as warnings in the database log, not as an error.

## 5. The API service's design

| Change | What happens |
|---|---|
| A statement reads a flat-row column that its dependencies do not declare | A change to that column alone does not fetch the query again. The board stays old with no error. `npm run typecheck` catches it for the board, count and search statements. |
| A statement reads a table other than `board.eagle_row` | Changes to that table are matched to the query only if a trigger logs them with a key the query listens to. Otherwise the result goes stale silently. This is why a live subscription on another table is a design task (`add-graphql-operation`, step 0). |
| The normal form of a query changes | Queries that were equal may stop sharing, which costs fetches, or queries that differ may start sharing a result, which is wrong. Both are silent. |
| Reading the change log by `sequence` in place of `transaction_id` | Rows become visible in commit order, not in insert order. A transaction that commits late would have a lower sequence than rows already read, and its changes would be skipped. |
| Fetching in parallel when a query is marked out of date during a fetch | An older result could arrive after a newer one and be sent last. The query fetches once more after the running fetch ends. |
| Polling in place of notifications | Not a free choice: `LISTEN` does not work on a replica. Moving the service to the primary would allow it and would put the read load there. |
| The closing of sockets on a polling outage is removed | The clients of a pod that cannot poll stay on results that no longer change, with nothing telling them. |
| The invalidation of all queries or the dropping of the cursor on a polling outage is removed | A pod that could not poll for longer than the change-log retention comes back with boards that miss changes, and no error. The retention must then cover the longest outage a running pod can have, which nothing bounds. |
| The order of shutdown steps | The shutdown signal must come first: it cancels running reads and ends the poll loop. The pools close last, after the loops have ended, or a running read fails on a closed pool. |
| `characterType` gets a default, or SQL starts to read it | It is part of no SQL. On the board, count, filter options and search queries it is part of the shared-query key. On `bankEagleIds`, `eaglesByIds` and `entityVersionChanges` it is required and validated, and used for nothing. The client sends it on all seven operations; a default would hide a client that left it out, and there is no column for SQL to compare it with. |

## 6. Names that other systems read

| Name | Read by | If it changes |
|---|---|---|
| Metric names and labels | Dashboards and alerts | They stop matching, silently. |
| The `kind` label values (`board`, `count`, `filter_options`, `eagle_search`) | The same | The same. A new kind adds a label value. |
| GraphQL operation, field and enum names | Every client, and saved boards that hold filter and option values | A client that sends the old name is refused. |
| `/liveness`, `/readiness`, `/metrics`, `/graphql` | The platform's probes and scrapers | Probes fail and the pod is restarted or taken out. |
| Environment variable names | The deployment | The service does not start: the configuration is validated at start. |

## 7. What other documents cover

- The client, and the organisation's logger, metrics and authentication services.
- Changes to `packages/client` and `packages/web`. The reference client is described in
  `packages/client/README.md`. It does not ship: the client is implemented in `apps/client` and is adapted from it, so it must stay
  correct against the API when an operation, a field or an enum value changes.
