# Monitoring and repair

This document is for the person who is asked "the board is wrong" or "the board is slow". It says what runs,
what each signal means, and where to look, in the order a change travels.

It gives no thresholds and no alert rules.

## 1. What runs

| What | How many | Connects to | Changes data |
|---|---|---|---|
| The API service | One or more pods | A read replica, one address | No |
| The database service | One pod | The primary of each reality | Yes: the `board` schema and its triggers |

The two do not talk to each other. Their only link is the database: the database service installs and keeps
the `board` schema on the primary, and the API service reads it on the replica.

Read `docs/01-architecture-overview.md` section 3 first. It follows one change from a source table to a client's screen in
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
| `GET /readiness` | The same. The service listens only after every reality was migrated and, where a migration asked for it, rebuilt, so an answer means "migrated, rebuilt and listening". | No answer. |

Both always answer `{"status":"ok"}`. If the migrations or the rebuild of a reality fail at start, the
process logs `Service startup failed` and exits with code 1 without ever listening.

A pod stays ready when triggers are lost, when the queue grows and when a job fails. On purpose: the repair
of lost triggers is a new release of the service (5.1), and a pod that is not ready would block the rollout
that brings it. Lost triggers, the queue and the jobs are in the metrics of 3.2 and in the log.

## 3. The metrics

Each service answers `GET /metrics`.

### 3.1 The API service

| Metric | What it tells you |
|---|---|
| `eagles_bff_database_change_polling_available` | 1 after a successful poll, 0 otherwise. **At 0, no board on this pod is being updated.** |
| `eagles_bff_database_change_polls_total` by `status` | Polls that succeeded and failed. |
| `eagles_bff_database_change_poll_duration_seconds` | How long one poll takes. A poll runs every 250 ms. |
| `eagles_bff_database_changes_total` | Change-log rows read. Flat at zero while source data is changing means changes are not arriving. |
| `eagles_bff_shared_query_refresh_duration_seconds` by `kind` | From a change marking a query out of date until its new result is fetched. The nearest thing to the delay a user sees; `docs/09-latency-stages-and-measurement.md` section 4 says what it leaves out. |
| `eagles_bff_shared_query_fetches_total` by `kind`, `outcome` | Fetches that succeeded, and whether the result `changed` or was `unchanged`. A high share of `unchanged` means queries are run that did not need to be. |
| `eagles_bff_query_fetch_duration_seconds` by `query`, `status` | Each database read. `status` is `ok`, `read_cancelled` or `error`. The error itself is in the log (3.3). |
| `eagles_bff_shared_query_result_items` by `kind` | The size of results. There is none for `count`, whose result is one number. |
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
| `board_db_job_failures_total` | Runs that failed. The label `job` says which: `sync queue drain`, `change-log cleanup` or `source tables report`. The log line `Board job failed` has the same field and the error. |
| `board_db_missing_source_triggers` | Board triggers missing on the source tables, counted every minute. **Above 0 means the Board follows nothing, or only a part.** |
| `board_db_missing_source_indexes` | Lookups of the Board in the source tables that no index serves, counted every minute. Above 0, syncs are slow, not wrong. |

**When a trigger or an index is missing,** the log has, once a minute, the error
`Board triggers or indexes are missing on the source tables`. Its fields tell which: `missingTriggers` and
`missingIndexes` are the numbers, and `tablesWithoutTriggers` names the tables.

- **A trigger is missing.** A restart does not put it back. Deploy a release that raises `timesApplied` of the
  migrations `board_source_indexes` and `board_source_triggers` in `sql/migrations.json` (5.1). A trigger that is
  on its table but does not fire always is counted as missing.
- **Only an index is missing.** The same release creates it, or create it by hand with
  `SELECT board.create_missing_source_indexes();`. Writes to the table wait while its index is built.

**When the report itself fails,** the two metrics keep their last value, so a 0 can be out of date. Only
`board_db_job_failures_total` with the job `source tables report` moves.

The three queue metrics are set after each run of the queue drain that succeeded, so they move while a long
queue is worked through, 500 rows for each run. While the drain fails they keep their last value, and only
the failure counter moves. They also keep their last value while a run waits for the lock of an eagle that
another transaction holds: nothing fails then, and nothing is counted.

A queue with rows in it is normal: a large statement puts its eagles there, and they are synced within about
a second. A queue whose oldest waiting age keeps growing is not.

### 3.3 The log lines of the API service that name a fault

| Log line | What it means |
|---|---|
| `Database change polling failed` | The change log could not be read. No board on this pod is being updated (2.1). |
| `Shared query fetch failed` | The SQL of one live query failed. The line has the `queryKind`, the `queryKey`, the number of its listeners and the error. The service tries again after a second, for as long as someone watches the query. |
| `Entity version fetch failed` | The versions of watched eagles could not be read. It is tried again after a second. |

A client is told nothing in any of these cases, except that its socket is closed after 10 seconds of failed
polls. It keeps its last result, or keeps waiting when it has none.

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
| One board never shows anything, and others work. | Step 8. |
| The board is right, but the details of an eagle (its card) are old. | Step 9. |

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

`triggers` must be three times the number of rows of `board.expected_source_triggers()`. The query counts
only triggers that are `ENABLE ALWAYS`.

A shorter way: `SELECT * FROM board.missing_source_triggers();` lists the missing ones, and returns no row
when all are there. The database service runs it every minute (`board_db_missing_source_triggers`, section
3.2).

**Triggers are missing:** the source tables were replaced, and the triggers went with them
(`docs/03-board-db-migrations-and-jobs.md` 4.6). No change reaches the flat table until the release of 5.1 is deployed. This is the first thing to rule out when everything is frozen.

`eagle_rows` and `eagle_source_rows` should be equal once the queue is empty, and `last_change_at` should be
recent if source data is changing.

### Step 3. Is the eagle waiting in the queue?

```sql
SELECT id, queue_reason, created_at, updated_at, failed_attempts, retry_at
  FROM board.eagle_sync_queue WHERE eagle_id = '<the eagle id>';
```

- **No row.** It is not waiting. Go to step 4.
- **A row with `failed_attempts` 0.** It is waiting for the drain. If `created_at` is more than a few
  seconds old, look for the reason in this order:
  1. The queue is long. The drain takes the oldest rows first, 500 in a run. `board_db_sync_queue_rows` falls from
     run to run.
  2. The drain does not run. Check that the database service's pod is up, then `board_db_job_failures_total`,
     then the log line `Board job failed` with the job `sync queue drain`.
  3. The drain waits for the lock of an eagle that another transaction holds. Then nothing fails and the queue
     metrics stand still (3.2).
- **A row with `failed_attempts` above 0.** Its sync by the drain fails. It is retried with a growing
  delay, 5 minutes at most; `retry_at` is the earliest next attempt. The reason is in the database log: a
  warning that begins with `board: queued eagle` and names the eagle.

`queue_reason` says why the eagle was queued:

| `queue_reason` | Why |
|---|---|
| `large_statement` | One statement affected more than 200 eagles, however many rows it changed. |
| `eagle_locked` | Another transaction was syncing the eagle at that moment. |
| `sync_failed` | Its sync inside the writer's transaction failed. The database log has a warning that begins with `board: sync of`. |

### Step 4. Is the flat row right?

```sql
SELECT updated_at, * FROM board.eagle_row WHERE eagle_id = '<the eagle id>';
```

Compare the columns with the source rows. `updated_at` is when the row was last written.

**The flat row is wrong and the eagle is not queued:** the likely cause is a missing trigger comparison for the
column that changed (`docs/02-flat-table-sync-and-triggers.md` 5.1). Any later
change to the eagle corrects the row. Section 5 lists what can correct it without one.

**The flat row is right:** the database did its part. Go on.

### Step 5. Was the change logged, and did the API service read it?

```sql
SELECT sequence, kind, operation, keys, impact, changed_fields, source_table, changed_at
  FROM board.change_log WHERE eagle_id = '<the eagle id>' ORDER BY sequence DESC LIMIT 20;
```

Rows are kept for three hours, or what `HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS` says. The cleanup runs
hourly, so a row can live up to an hour longer.

`changed_fields` lists the flat-row columns that changed. `impact` says who must hear of it: 1 board
queries, 2 the entity stream, 4 filter options, added together.

Some changes are not logged under the id of an eagle, and the query above does not find them. A preset has
`kind` 1 and its own id as `eagle_id`. A change to a wolf's or hawk's name, or to the lists of the filter panel,
has `kind` 2 and the `eagle_id` `0`:

```sql
SELECT sequence, kind, eagle_id, keys, impact, source_table, changed_at
  FROM board.change_log WHERE kind IN (1, 2) ORDER BY sequence DESC LIMIT 20;
```

- **No row for the change:** if the change is older than the time rows are kept, its row may have been deleted.
  Otherwise nothing was logged: either the change touched nothing the Board uses, or the sync found the flat
  row already equal. Go back to step 4.
- **A row is there:** the same row must be on the replica. Run the query there. If it is missing, the replica
  is behind:

  ```sql
  SELECT now() - pg_last_xact_replay_timestamp() AS replica_delay;
  ```

  This is the time since the last transaction the replica applied. When the primary writes nothing it grows
  too, although the replica is not behind. Trust it only while the primary is writing.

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
  ignored. `docs/05-query-models-and-normalization.md` 3.2.
- **The board selects by a preset.** A preset's content is read with each fetch; a change to the preset is a
  change-log row of kind 1.
- **None of these:** the query's declared columns may not cover the column that changed, so the change was
  judged not to affect it. That is a defect, the kind `npm run typecheck` exists to catch
  (`docs/04-api-service-shared-live-queries.md` 4.2). Record the query and the changed column.

Reconnecting the client makes it subscribe again and fetch a fresh result. It is a way to confirm the data is
right, not a fix.

### Step 8. One board never shows anything

The SQL of this board probably fails every time, and the client is not told. Look in the API service's log for
`Shared query fetch failed`, repeated every second with the same `queryKey`. The `error` says why.
`eagles_bff_query_fetch_duration_seconds` with `status="error"` counts the same failures.

- **The error is a statement timeout:** the query is too slow for `HERD_PG_STATEMENT_TIMEOUT_MS`.
- **The error is about a value in the query:** the client sent something that passed the input checks and that the
  database cannot use. The client must send another query.
- **There is no such line:** check that polling works (step 5). While polling is down, a new query does not
  fetch at all.

### Step 9. The board is right and the card is old

The details of an eagle do not come from the flat row. `eaglesByIds` reads them from the source tables on the
replica, and a client asks for them again only when the entity stream sends a new version
(`docs/04-api-service-shared-live-queries.md` section 6).

1. **Was the change logged?** Run the first query of step 5. The row must have an `impact` that includes 2. If there
   is none, no trigger reports the column that changed. **A change to `updatedAt` alone is never reported**
   (`docs/decisions/011-eagle-details-stay-in-the-source-tables.md`).
2. **Is the row on the replica?** As in step 5.
3. **Did the service read the version?** Look for the log line `Entity version fetch failed`.
4. **Does the client watch the eagle?** `eagles_bff_entity_version_subscriptions` counts the watched eagles. An
   eagle that the client does not watch gets no new version.

## 5. What can put things right

Each of these writes to the primary.

| Action | Use it when |
|---|---|
| Deploy the release that raises `timesApplied` (5.1) | Triggers are missing after the source tables were replaced. |
| Rebuild every flat row (5.2) | Flat rows are wrong and the triggers are there. |
| Drain the queue by hand (5.3) | The database service is down, or an eagle fails and you want to see why. |
| Create the missing triggers by hand (5.4) | Triggers are missing and a release cannot be deployed now. |

### 5.1 Deploy a release that raises `timesApplied`

Every start of the database service brings the migrations to the state `sql/migrations.json` asks for and takes up
the queue again. A start does not look for missing triggers. **After the source tables were replaced, deploy
a release that raises `timesApplied` of the migrations `board_source_indexes` and `board_source_triggers` in `sql/migrations.json`**, each by one:

```json
{ "name": "1796256000004_board_source_indexes", "state": "up", "timesApplied": 2 },
{ "name": "1796256000012_board_source_triggers", "state": "up", "timesApplied": 2 }
```

The start of that release reverts the two migrations and applies them again, which drops and creates the
Board's source indexes and triggers. The trigger migration then computes every flat row again, in the
same transaction. It writes a change-log row for each row it corrects, so open boards follow
(`docs/03-board-db-migrations-and-jobs.md` 4.6).

- A start with the same numbers as the database rebuilds nothing.

**Cost:** the queue waits while the service is down. The rebuild holds source writes for a full pass over
the eagles, and the pod does not listen until it ends.

### 5.2 Rebuild every flat row

A rebuild restores a missing row, removes a leftover one and corrects a wrong one. `CALL board.rebuild();` runs in your session, 500 eagles to a transaction. It cannot run inside a
transaction.

Every rebuild logs a change for each row it corrects, and one row that tells every client to check its
watched eagles. Open boards follow without a restart of the API service.

**Cost:** about one full pass over the data. The source tables are not locked. A write to an eagle does not
wait either: while the 500 that include it are recomputed, its own sync goes to the queue (`eagle_locked`).

The two row counts of section 4, step 2 show a missing or a leftover row. To find a row that exists and is wrong,
compare it with its source rows (section 4, step 4).

### 5.3 Drain the queue by hand

`SELECT board.sync_queued_eagles(500);` syncs up to 500 due queue rows, as the queue drain does, and returns how
many it took. It can run beside the service.

- **When one eagle fails, the call still succeeds.** The reason comes as a warning in your session, beginning
  with `board: queued eagle`, and the row stays in the queue.
- **An eagle that failed before is skipped until its `retry_at`** (section 4, step 3). A result of 0 means that no
  row is due, not that the queue is empty.

**Cost:** one run of the drain.

### 5.4 Create the missing triggers by hand

`SELECT board.create_missing_source_triggers();` creates only the triggers that are missing and returns
their number.

It leaves the flat rows as they are. The changes made while the triggers were missing are still not in the
flat table, so a rebuild (5.2) must follow. The release of 5.1 does both together, and is the normal way:
this by-hand way leaves `timesApplied` in the database as it was.

**Cost:** a short lock on each table that gets a trigger. It waits behind a running write.

### 5.5 What is not a repair

- **A restart alone does not put triggers back.** Only a raised `timesApplied` does (5.1).
- **Setting the trigger migration to `down` and then to `up` is not the way either.** It needs two
  deployments, and the Board follows nothing between them.

## 6. Events to expect

### 6.1 The source tables are replaced

- **You see:** boards stop changing. Within a minute `board_db_missing_source_triggers` is above 0 and the
  database service logs an error. It stays ready.
- **Do:** deploy the release of 5.1, which also holds the Board's changes if the structure changed. It
  should be a step of the replacement itself.

### 6.2 The release after a replacement starts

- **You see:** the pod does not listen while it rebuilds, and source writes wait. Then the log has
  `Board migrations are in their configured states`, with the two migrations among the applied ones, and the open boards that show a corrected row fetch again.
- **Do:** allow for it in the pod's start-up time.
- **If the start fails** with `Board migrations failed for reality <reality>`, the error names the migration and
  says why. The likely causes: a table held by another transaction for longer than the lock timeout, a release
  that does not match the new tables, or a database user that may not create triggers there. `board rebuild
  failed` with two numbers means that the flat table did not end with one row for each eagle.
- **One failed reality stops all of them.** The realities are migrated one after the other. Those before the failed
  one stay migrated, those after it are not touched, and the process exits. Until a pod runs again, no
  reality's queue is drained.

### 6.3 The first install in a reality

- **You see:** the whole install is one transaction. Source writes wait from the first migration that
  locks a source table (the source indexes, or else the triggers) until the build and the indexes commit.
  The pod does not listen until then.
- **Do:** allow for it in the pod's start-up time. See
  `docs/decisions/001-initial-build-locks-source-writes.md`.

### 6.4 The database service restarts

- **You see:** the queue is not drained for some seconds. Changes that sync inside the writer's transaction
  are not affected.
- **Do:** nothing.

### 6.5 An API pod cannot read the replica for more than 10 seconds

- **You see:** the pod is not ready and closes its sockets with code 1013, again every second while it
  lasts. Clients reconnect; with another healthy pod they get fresh results there. If no pod can read the
  replica, clients reconnect and are closed in a loop until it is back.
- **Do:** find why polling fails. The log line `Database change polling failed` carries the error.
- **The client:** the `graphql-ws` client treats 1013 as worth a retry, but by default gives up after 5
  failed connection attempts in a row. A client that keeps that default stays disconnected after an outage
  of every pod. The reference client in `packages/client` retries without end.

### 6.6 An API service pod restarts

- **You see:** its clients lose their connection. A client that connects and subscribes again gets a fresh
  result.
- **Do:** nothing on the service.

### 6.7 The replica falls behind

- **You see:** every board is late by the same amount. `/readiness` stays 200.
- **Do:** section 4, step 6.
