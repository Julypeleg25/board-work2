# Operations

This document is for the person who is asked "the board is wrong" or "the board is slow". It says what runs,
what each signal means, and where to look, in the order a change travels.

It gives no thresholds and no alert rules: those depend on production numbers that were not measured.

> A line marked **To fill in the actual repo** describes something that exists only there.

## 1. What runs

| What | How many | Connects to | Changes data |
|---|---|---|---|
| The API service | **To fill in the actual repo** | A read replica, one address | No |
| The database service | One pod | The primary of each reality | Yes: the `board` schema and its triggers |

The two do not talk to each other. Their only link is the database: the database service installs and keeps
the `board` schema on the primary, and the API service reads it on the replica.

Read `docs/01-overview.md` section 3 first. It follows one change from a source table to a client's screen in
numbered steps; section 4 below uses the same path.

## 2. The health answers

### 2.1 The API service

| Address | 200 means | Otherwise |
|---|---|---|
| `GET /liveness` | The process is up. | No answer. |
| `GET /readiness` | Change polling works: the last poll succeeded, and the service is not shutting down. The same state as `eagles_bff_database_change_polling_available`. | 503 |

A pod whose polling is down is not ready, and cannot tell its clients about changes. It does not serve stale results as fresh ones:
a shared query does not fetch while polling is down, and fetches again when polling returns. After 10 seconds
of failed polls the pod closes every client socket with code 1013, so its clients reconnect and reach a pod
that works. You see it as a step in `eagles_bff_websocket_connections_closed_total` with `code="1013"`, and
as the log line `Database change polling failed` once a second.

### 2.2 The database service

| Address | 200 means | Otherwise |
|---|---|---|
| `GET /liveness` | The process is up and listening. | No answer. |
| `GET /readiness` | The same. The service listens only after every reality was migrated and, where needed, restored on its source tables, so an answer means "migrated, restored and listening". | No answer. |

Both always answer `{"status":"ok"}`. If the migrations or the restore of a reality fail at start, the
process logs `Service startup failed` and exits with code 1 without ever listening.

A pod stays ready when triggers are lost, when the queue grows and when a job fails. On purpose: the repair
of lost triggers is a start of the service, and a pod that is not ready would block the rollout that brings
it. Lost triggers, the queue and the jobs are in the metrics of 3.2 and in the log.

## 3. The metrics

Each service answers `GET /metrics`. **To fill in the actual repo:** in production the metrics go through the
organisation's own service; the names below may be the same or mapped.

### 3.1 The API service

| Metric | What it tells you |
|---|---|
| `eagles_bff_database_change_polling_available` | 1 after a successful poll, 0 otherwise. **At 0, no board on this pod is being updated.** |
| `eagles_bff_database_change_polls_total` by `status` | Polls that succeeded and failed. |
| `eagles_bff_database_change_poll_duration_seconds` | How long one poll takes. A poll runs every 250 ms. |
| `eagles_bff_database_changes_total` | Change-log rows read. Flat at zero while source data is changing means changes are not arriving. |
| `eagles_bff_shared_query_refresh_duration_seconds` by `kind` | From a change marking a query out of date until its new result is fetched. The nearest thing to the delay a user sees, but it starts only after the poll has read the change and ends before the result is sent: `docs/11-where-the-time-goes.md` section 4. |
| `eagles_bff_shared_query_fetches_total` by `kind`, `outcome` | Fetches whose result `changed` or was `unchanged`. A high share of `unchanged` means queries are run that did not need to be. |
| `eagles_bff_query_fetch_duration_seconds` by `query`, `status` | Each database read. `status` is `ok`, `read_cancelled` or an error. |
| `eagles_bff_shared_query_result_items` by `kind` | The size of results. |
| `eagles_bff_active_shared_queries` by `kind` | Distinct live queries on this pod. |
| `eagles_bff_shared_query_subscriptions` by `kind` | Subscriptions to them. The gap between the two is how much sharing saves. |
| `eagles_bff_subscription_updates_sent_total` by `kind` | Updates handed to clients. |
| `eagles_bff_entity_version_streams` | Open entity streams, one for each connected client that uses them. |
| `eagles_bff_entity_version_subscriptions` | Watched eagles, counted once for each client that watches. |
| `eagles_bff_websocket_connections_opened_total`, `..._closed_total` by `code` | Connections. |
| `eagles_bff_active_read_connections` | Pool connections in use. The pool holds `HERD_PG_MAX_CONNECTIONS`. |
| `eagles_bff_pending_read_acquisitions` | Reads waiting for a free connection. Above zero for long means the pool is too small for the load, or queries are slow. |

The kinds are `board`, `count`, `filter_options` and `eagle_search`. The updates-sent metric has one more,
`entity_versions`.

### 3.2 The database service

Every metric below has the label `reality`. The process metrics of the metrics library are served too,
without it.

| Metric | What it tells you |
|---|---|
| `board_db_sync_queue_rows` | Rows in the sync queue after the last run of the queue drain. |
| `board_db_sync_queue_failed_rows` | Those of them whose sync by the drain failed at least once. |
| `board_db_sync_queue_oldest_waiting_seconds` | The age of the oldest queue row that has not failed; 0 when none waits. **This is how far behind the oldest waiting eagle is.** |
| `board_db_job_failures_total` | Runs that failed. The label `job` says which: `sync queue drain`, `change-log cleanup`, `rebuild` or `source tables report`. The log line `Board job failed` has the same field and the error. |
| `board_db_missing_source_triggers` | Board triggers missing on the source tables, counted every minute. **Above 0 means the Board follows nothing or only a part:** restart the database service (section 5). The log has the error `Board triggers or indexes are missing on the source tables` with the tables. |
| `board_db_missing_source_indexes` | Lookups of the Board in the source tables that no index serves, counted every minute. Above 0, syncs are slow, not wrong. The same restart creates them only if it restores (a trigger is missing too, or a rebuild is requested); otherwise call `SELECT board.create_missing_source_indexes();` by hand. |

The three queue metrics are set after each run of the queue drain that succeeded, so they move while a long
queue is worked through, 500 rows for each run. While the drain fails they keep their last value, and only
the failure counter moves. They also keep their last value while a run waits for the lock of an eagle that
another transaction holds: nothing fails then, and nothing is counted.

A queue with rows in it is normal: a large statement puts its eagles there, and they are synced within about
a second. A queue whose oldest waiting age keeps growing is not.

## 4. A board shows old or wrong data

Work along the path of the change. Each step either clears a part or names it.

The queries below only read. Run them on the **primary** of the reality unless the step says otherwise.

### Step 1. Is it one eagle, or everything?

| What you see | Go to |
|---|---|
| No board changes at all, on any client. | Step 2, then step 5. |
| Changes arrive, but late. | Step 6. |
| One eagle, or a few, are wrong; the rest are current. | Step 3. |
| An eagle is right in the data and missing from one board. | Step 7. |

### Step 2. Are the triggers there?

```sql
SELECT count(*) AS triggers
  FROM pg_trigger source_trigger
  JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
 WHERE NOT source_trigger.tgisinternal
   AND trigger_function.pronamespace = to_regnamespace('board')
   AND source_trigger.tgenabled = 'A';

SELECT (SELECT count(*) FROM herd.eagle) AS eagle_source_rows, count(*) AS eagle_rows
  FROM board.eagle_row;

SELECT max(changed_at) AS last_change_at FROM board.change_log;
```

`triggers` must be 57: three for each of the 19 rows of `board.expected_source_triggers()`. The query counts
only triggers that are `ENABLE ALWAYS`. The database service counts the missing ones every minute
(`board_db_missing_source_triggers`, section 3.2); `SELECT * FROM board.missing_source_triggers();` lists
them.

**Fewer triggers than expected:** the source tables were replaced, which happens about once a month, and the
triggers went with them. From that moment no change reaches the flat table, until the database service is
started again (section 5). This is the first thing to rule out when everything is frozen.

`eagle_rows` and `eagle_source_rows` should be equal once the queue is empty, and `last_change_at` should be
recent if source data is changing.

### Step 3. Is the eagle waiting in the queue?

```sql
SELECT id, queue_reason, created_at, updated_at, failed_attempts, retry_at
  FROM board.eagle_sync_queue WHERE eagle_id = '<the eagle id>';
```

| Result | Meaning |
|---|---|
| No row. | It is not waiting. Go to step 4. |
| A row with `failed_attempts` 0. | It is waiting for the drain. If `created_at` is more than a few seconds old, the drain is not running: check that the database service's pod is up, `board_db_job_failures_total`, and the log line `Board job failed` with the job `sync queue drain`. |
| A row with `failed_attempts` above 0. | Its sync by the drain fails. It is retried with a growing delay, 5 minutes at most; `retry_at` is the earliest next attempt. The reason is in the database log, as a warning that begins with `board: queued eagle` and names the eagle. |

`queue_reason` says why it was queued: `large_statement` (one statement affected more than 200 eagles,
however many rows it changed), `eagle_locked` (another transaction was syncing the eagle at that moment),
`sync_failed` (its sync inside the writer's transaction failed; the database log holds a warning that begins
with `board: sync of`).

### Step 4. Is the flat row right?

```sql
SELECT updated_at, * FROM board.eagle_row WHERE eagle_id = '<the eagle id>';
```

Compare the columns with the source rows. `updated_at` is when the row was last written.

**The flat row is wrong and the eagle is not queued:** this is the overlap case of
`docs/02-board-database.md` 4.2, or a missing trigger comparison for the column that changed. Any later
change to the eagle corrects the row. Section 5 lists what can correct it without one.

**The flat row is right:** the database did its part. Go on.

### Step 5. Was the change logged, and did the API service read it?

```sql
SELECT sequence, kind, operation, keys, impact, changed_fields, source_table, changed_at
  FROM board.change_log WHERE eagle_id = '<the eagle id>' ORDER BY sequence DESC LIMIT 20;
```

Rows are kept for three hours, or what `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` says. Because the cleanup runs hourly, a row can live up to an hour longer. `changed_fields` lists the flat-row columns that changed; `impact` says who must
hear of it (1 board queries, 2 the entity stream, 4 filter options, added together).

- **No row for the change:** nothing was logged. Either the change touched nothing the Board uses, or the sync
  found the flat row already equal. Go back to step 4.
- **A row is there:** the same row must be on the replica. Run the query there. If it is missing, the replica
  is behind:

  ```sql
  SELECT now() - pg_last_xact_replay_timestamp() AS replica_delay;
  ```

- **The row is on the replica:** look at the API service. `eagles_bff_database_change_polling_available`
  must be 1 and `eagles_bff_database_changes_total` must be rising. If polling is at 0, the pod's log says why
  each poll fails.

### Step 6. Changes arrive late

The time a user waits is the sum of these, in order:

| Part | Where to see it |
|---|---|
| The queue, for an eagle that went through it. | `board_db_sync_queue_oldest_waiting_seconds` |
| Replication to the replica. | `replica_delay` in step 5 |
| The poll. | Up to 250 ms, plus `eagles_bff_database_change_poll_duration_seconds` |
| Running the query again. | `eagles_bff_shared_query_refresh_duration_seconds`, and `eagles_bff_query_fetch_duration_seconds` for the read alone |
| Waiting for a pool connection. | `eagles_bff_pending_read_acquisitions` above zero |

A query that is marked out of date while it is still fetching is fetched once more after it finishes, not in
parallel. Under a stream of changes, a slow board query is therefore always one fetch behind.

### Step 7. The data is right and one board does not show it

The change reached the service and this query was not run again, or was run and gave the same result.

- **The board has more eagles than `HERD_BOARD_RESULT_LIMIT`** (10,000 by default). The result holds the
  first ones in sort order; the eagle is beyond the limit. The result's `total` and `limitedCount` differ.
- **The filter is `isTimeCritical` alone.** It takes effect only next to certain other filters; alone it is
  ignored. `docs/05-packages.md` 3.2.
- **The board selects by a preset.** A preset's content is read with each fetch; a change to the preset is a
  change-log row of kind 1.
- **None of these:** the query's declared columns may not cover the column that changed, so the change was
  judged not to affect it. That is a defect, the kind `npm run typecheck` exists to catch
  (`docs/04-board-api-service.md` 4.2). Record the query and the changed column.

Reconnecting the client makes it subscribe again and fetch a fresh result. It is a way to confirm the data is
right, not a fix.

## 5. What can put things right

Each of these writes to the primary. **To fill in the actual repo:** who may run them, and how.

| Action | What it does | Cost |
|---|---|---|
| Restart the database service. | It brings the migrations to the state `sql/migrations.json` asks for and takes up the queue again. **When a trigger is missing** it also creates the missing source indexes and triggers and computes every flat row again, in one transaction, with a change-log row for each row it corrects, so open boards follow (`docs/03-board-db.md` 4.6). It does the same when a row of `board.rebuild_request` that blocks source writes is open. Otherwise it rebuilds nothing. It restores only while every migration is configured `up`. | The queue waits while it is down. A restore holds source writes for a full pass over the eagles; the pod does not listen until it ends. |
| `CALL board.rebuild();` | Recomputes every flat row, 500 eagles to a transaction: restores a missing row, removes a leftover one, corrects a wrong one. It cannot run inside a transaction. | About one full pass over the data. The source tables are not locked. A write to an eagle does not wait either: while the 500 that include it are recomputed, its own sync goes to the queue (`eagle_locked`). |
| `SELECT board.sync_queued_eagles(500);` | Syncs up to 500 due queue rows by hand, as the queue drain does, and shows the error if the call fails. It can run beside the service. | One run of the drain. |
| `SELECT board.create_missing_source_triggers();` | Creates only the triggers that are missing and returns their number. The restart does this and the rebuild together; by hand it leaves the flat rows as they are, so a rebuild must follow. | A short lock on each table that gets a trigger; it waits behind a running write. |
| `INSERT INTO board.rebuild_request (blocks_source_writes) VALUES (false);` | The running service computes every flat row again in the background, 500 eagles each step, and closes the request (`finished_at`). The same work as `CALL board.rebuild()`, but it continues after a restart. | As `board.rebuild`. |

Nothing counts the flat rows a rebuild would correct. The two row counts of section 4, step 2 show only a
missing or a leftover row, not a row that exists and is wrong.

After lost triggers are back, the changes made while they were missing are still not in the flat table. A
rebuild is needed as well, and the restart does both. Every rebuild logs a change for each row it corrects
and one row that tells every client to check its watched eagles, so open boards follow without a restart of
the API service.

**Reverting the trigger migration is not the way to put triggers back.** The restart does it without a
change to `sql/migrations.json`.

There is no documented way to recompute one single eagle by hand. The only repair is the full rebuild. See
`docs/TO-ANSWER.md`.

## 6. Events to expect

| Event | What you see | What to do |
|---|---|---|
| The source tables are replaced, about monthly. | Boards stop changing. Within a minute `board_db_missing_source_triggers` is above 0 and the database service logs an error; it stays ready. | Restart the database service, with the new release if the structure changed. It should be a step of the replacement itself. |
| The database service starts after a replacement. | The pod does not listen while it restores; source writes wait. Then the log has `Board is restored on the source tables`, and the open boards that show a corrected row fetch again. | Allow for it in the pod's start-up time. If the start fails with `Board restore on the source tables failed`, the error says why: a table held by another transaction for longer than the lock timeout, a release that does not match the new tables, or a database user that may not create triggers there. |
| The first install in a reality. | The whole install is one transaction. Source writes wait from the first migration that locks a source table (the source indexes, or else the triggers) until the build and the indexes commit. The pod does not listen until then. | Allow for it in the pod's start-up time. `docs/decisions/002-...` |
| The database service restarts. | The queue is not drained for some seconds. Changes that sync inside the writer's transaction are not affected. | Nothing. |
| An API pod cannot read the replica for more than 10 seconds. | The pod is not ready and closes its sockets with code 1013, again every second while it lasts. Clients reconnect; with another healthy pod they get fresh results there. If no pod can read the replica, clients reconnect and are closed in a loop until it is back. | Find why polling fails: the log line `Database change polling failed` carries the error. The `graphql-ws` client (version 6 in this repository) treats 1013 as worth a retry, but by default gives up after 5 failed connection attempts in a row; the stand-in client in `packages/client` retries without end. **To fill in the actual repo:** how the real client retries after code 1013. If it keeps the default, an outage of every pod ends with clients that stay disconnected. |
| An API service pod restarts. | Its clients lose their connection. A client that connects and subscribes again gets a fresh result. | Nothing on the service. **To fill in the actual repo:** whether the real client reconnects by itself. |
| The replica falls behind. | Every board is late by the same amount. `/readiness` stays 200. | Section 4, step 6. |

## 7. To fill in the actual repo

- The number of API service pods, and how clients are spread over them.
- Where the logs of both services are read.
- The dashboards and the alert rules, with their thresholds.
- Who may run the actions of section 5 on a production primary.
- Who is called when a reality's triggers are lost.
