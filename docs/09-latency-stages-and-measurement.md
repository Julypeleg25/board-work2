# Latency: the stages of a change, and how each is measured

Read this before you measure anything, and before you try to make anything faster.

A user's complaint is always one of two: **"the board took long to open"** or **"I changed something and the
board showed it late"**. Each is a chain of stages. This document walks both chains and says for every stage:
what limits it, how to measure it, and what it looks like when that stage is the slow one.

**Every number in this document is a constant or a setting in the code.**

The rule that follows from the map: **find the slow stage first, then work on it.** A faster SQL statement
does nothing for a board that is late because the replica is behind.

## 1. The two chains in one picture

```
A change reaching an open board

  writer's statement ──► commit ──► replica ──► poll ──► match ──► wait ──► SQL ──► compare ──► send ──► client
        B1                 B2         B3         B4       B5        B6       B7       B8         B9      B10

Opening a board

  connect ──► subscribe ──► shared already? ──► wait ──► SQL ──► send ──► client
     A1          A2              A3              B6       B7      B9      B10
```

Opening a board shares its last four stages with the other chain.

## 2. A change reaching an open board

### B1. The writer's statement, with the Board's trigger inside it

- **What happens.** The replicator writes a source table. The trigger finds the affected eagles. For up to
  200 of them it recomputes their flat rows inside the same statement; for more it only puts them in the
  queue (`docs/02-flat-table-sync-and-triggers.md` 5.4).
- **What limits it.** The cost of `board.write_eagle_rows` for the affected eagles. The per-eagle lock never
  makes a statement wait: when another transaction is syncing one of its eagles, the statement's eagles go
  to the queue (`eagle_locked`).
- **If the eagles were queued:** the drain starts every second and takes 500 queue rows at a time. A full run is
  followed at once by the next, so a statement of 10,000 eagles needs at least twenty runs, with no pause between them.
  Each run is one transaction, so an open board can get a new result after each. A row that failed waits
  2 seconds, doubled for each further failed attempt, at most 5 minutes.
- **How to measure the trigger.** It runs in the writer's session, so no metric of the services holds its time. Run
  `EXPLAIN (ANALYZE)` of the writing statement on a disposable database: it executes the statement and shows the
  time of each trigger by name.
- **How to measure the queue.** `board_db_sync_queue_oldest_waiting_seconds`, `board_db_sync_queue_rows` and
  `board_db_sync_queue_failed_rows`, set after each run of the drain that passed. While a run fails or waits for a
  lock they keep their last value (`docs/07-monitoring-and-repair.md` 3.2).
- **Slow looks like:** the replicator's pages take longer than before the Board was installed; or the oldest
  waiting row's age grows. That age counts only rows that never failed; rows that failed are counted apart
  and wait for their retry.

### B2. Commit

- **What happens.** The change-log row becomes visible to others only when the writer's transaction commits.
- **What limits it.** How long the replicator keeps its transaction open after the statement. A page of
  many statements that commits at the end delays every change in it until that end.
- **How to measure.** On the primary, `pg_stat_activity` shows the open transactions and when each began
  (`xact_start`). Afterwards, `board.change_log` shows it: `changed_at` is the moment a row was written, before its
  commit, and `transaction_id` is the transaction that wrote it. The time between the first and the last
  `changed_at` of one transaction is the least that its first change waited.
- **Slow looks like:** changes arrive in bursts, all at once, with a regular gap between bursts.

### B3. The replica

- **What happens.** The API service reads a replica. A change exists for it only when the replica has
  replayed it.
- **What limits it.** Replication delay. The service does not control it.
- **How to measure.** On the replica: `SELECT now() - pg_last_xact_replay_timestamp()`. It also grows when the
  primary writes nothing, so trust it only while the primary is writing. On the primary: `pg_stat_replication`.
- **Slow looks like:** every board on every pod is late by the same amount, and every metric of the API
  service looks healthy. The delay is in no metric of the service, so ask the databases.

### B4. The poll

- **What happens.** `DatabaseChangeMonitor` reads the change log, waits 250 ms after the read ended, and
  reads again.
- **What limits it.** Up to 250 ms of waiting, plus the poll itself. A poll reads every row since the oldest
  transaction that was open at the previous poll, so one long transaction on the primary makes every poll
  larger until it ends. A statement of the poll times out after 5 seconds. A failed poll is tried again after
  one second.
- **How to measure.** `eagles_bff_database_change_poll_duration_seconds`;
  `eagles_bff_database_change_polls_total` by `status`.
- **Slow looks like:** the poll duration climbs steadily and then drops at once (a long transaction ended);
  or polls fail: then `/readiness` is 503, and 10 seconds after the last successful poll the clients are
  disconnected.

### B5. Matching the change to queries

- **What happens.** Each change-log row is matched to the live queries it can affect, by keys and then by
  changed fields (`docs/04-api-service-shared-live-queries.md` section 4). It runs in the process, with no I/O.
- **What limits it.** The number of rows in the poll times the queries registered under their keys.
- **How to measure.** Take a CPU profile of the service. The time is under `notifyImpactedQueries`.
- **Slow looks like:** the event loop is busy after each poll that read many rows. A match that is too wide costs
  more than the matching itself: see B8.

### B6. Waiting to start

Three waits can come before the SQL runs.

- **A fetch of the same query is already running.** The change only marks the query out of date; the new
  fetch starts when the running one ends (`docs/04-api-service-shared-live-queries.md` 5.2). The wait is at most
  one fetch.
- **The last fetch of the query failed.** The next one starts a second later. The log line
  `Shared query fetch failed` names the query and the error.
- **No free connection.** The read pool has 8 connections for each pod (`HERD_PG_MAX_CONNECTIONS`). A ninth
  fetch waits, up to 10 seconds (`HERD_PG_ACQUIRE_TIMEOUT_MS`), then fails and is retried a second later.
- **How to measure.** `eagles_bff_active_read_connections` against the pool size, and
  `eagles_bff_pending_read_acquisitions`.
- **Slow looks like:** pending acquisitions above zero for more than a moment. Then the cause is either slow
  statements (B7) or more distinct boards than the pool can serve. `eagles_bff_active_shared_queries` says how
  many distinct queries the pod runs.

### B7. The SQL

- **What happens.** One statement over `board.eagle_row`, in a read-only transaction. A query that selects by
  presets first reads `herd.preset` in the same transaction.
- **What limits it.** The plan and the data. The statement timeout is 30 seconds
  (`HERD_PG_STATEMENT_TIMEOUT_MS`). A board returns at most 10,000 eagles (`HERD_BOARD_RESULT_LIMIT`).
- **How to measure.** `eagles_bff_query_fetch_duration_seconds` by `query` and `status`. **It includes the
  wait for a connection of B6**, so read it together with the pending acquisitions. The label `query` is `board`,
  `count`, `filter_options` or `eagle_search` for a live query. For one statement: `EXPLAIN (ANALYZE, BUFFERS)`
  with the real parameters.
- **Slow looks like:** the fetch duration of one `query` is high while pending acquisitions are zero.

### B8. Compare

- **What happens.** The service builds the result from the rows and compares it with the last one. An equal
  result is not sent.
- **What limits it.** The size of the result; the comparison walks both.
- **How to measure.** `eagles_bff_shared_query_fetches_total` by `kind` and `outcome` (`changed`, `unchanged`)
  counts the comparisons. Their time is in a CPU profile, under `onQueryResultFetched`.
- **Slow looks like:** not slow, but wasteful: a high share of `unchanged` means stage B5 matched changes
  that could not alter the result, and stages B6 and B7 ran for nothing.

### B9. Send

- **What happens.** The whole result is handed to every subscriber of the query and written to its socket.
  A client that reads slower than results arrive gets only the newest
  (`docs/04-api-service-shared-live-queries.md` 5.4).
- **What limits it.** The size of the result, times the subscribers.
- **How to measure.** `eagles_bff_subscription_updates_sent_total` by `kind` counts them;
  `eagles_bff_shared_query_result_items` by `kind` gives the size in items. For the time, take a CPU profile:
  it shows the serialisation. For the bytes, read the socket's frames in the browser, or `board_update_bytes`
  of the performance suite.
- **Slow looks like:** the event loop is busy while the database is idle.

### B10. The client

- **What happens.** The message crosses the network, the client parses it and draws the board.
- **What limits it.** The client's code and the size of the result.
- **How to measure.** In the browser: the socket's frames with their times, and a recording in the
  Performance tab.
- **Slow looks like:** the frame arrives promptly and the screen changes late.

**The details of an eagle take the same way with one more step.** After B4 the service fetches the versions of the
watched eagles that changed (`query="entity_versions"` in the metric of B7) and sends the new ones. The client
then fetches the eagle with `eaglesByIds` (`query="eagles_by_ids"`). The waits of B6 are the same
(`docs/04-api-service-shared-live-queries.md` section 6).

## 3. Opening a board

### A1. Connect

A WebSocket connection and the `graphql-ws` handshake. `eagles_bff_websocket_connections_opened_total` counts
them, and `eagles_bff_websocket_connections_closed_total` by `code` counts the closed ones. A pod that could not
poll for 10 seconds closes its sockets with code 1013 (`docs/04-api-service-shared-live-queries.md` 3.4). The
performance suite times the handshake: `socket_connect_ms`.

### A2. Subscribe

GraphQL checks the shape, zod checks and converts the input, the query is brought to its normal form and its
key is computed. This runs in the process, with no I/O. A CPU profile shows it.

### A3. Is this query already running?

- **Yes, and it has a result:** the subscriber gets it at once, with no SQL. This is the fast path, and it is
  the reason equal boards share one query.
- **Yes, and its first fetch is still running:** the subscriber waits for that fetch.
- **No:** a new shared query starts, and the chain continues at B6.
- **How to measure.** The gap between `eagles_bff_shared_query_subscriptions` and
  `eagles_bff_active_shared_queries` is how much sharing happens.
- **Slow looks like:** boards that should be equal do not share, because their queries differ in something
  that does not matter. Every such difference is a full fetch.

Then B6, B7, B9 and B10 as above. Stage B8 always sends on a first result.

**While change polling is down, no first fetch starts.** A board opened then, whose query has no result yet, shows
nothing until polling returns. When polling stays down, the socket is closed (B4).

## 4. Which metric covers which stages

| Metric | Covers | Leaves out |
|---|---|---|
| `eagles_bff_shared_query_refresh_duration_seconds` by `kind` | From the service learning of a change until the query is current again: B6, B7 and B8, including a second fetch when changes kept arriving, and failed fetches with their retries. | B1 to B5 before it; B9 and B10 after it. |
| `eagles_bff_query_fetch_duration_seconds` by `query`, `status` | One read: the wait for a connection and the SQL. B6 in part, and B7. | Everything else. |
| `eagles_bff_database_change_poll_duration_seconds` | One poll. Part of B4. | The 250 ms between polls. |
| `board_db_sync_queue_oldest_waiting_seconds` | The queued path of B1. | The inline path, and rows that failed before. |

The first three are histograms. Their buckets go from 5 ms to 120 s for the refresh and the fetch, and from 1 ms to
30 s for the poll. A percentile read from them is only as exact as the bucket it falls in.

The refresh duration is the nearest to what a user waits, and it starts only after the poll has read the change.
For the whole chain, use the performance suite (section 5).

## 5. How to measure what is outside the metrics

| Stage | How to measure it |
|---|---|
| The whole chain | The scenario `change-latency` of the performance suite (`performance/README.md`). `source_write_ms` is the write with its commit (B1 and B2), and `change_to_client_ms` is the time from its end until the client received the result (B3 to B9). |
| B1 | `EXPLAIN (ANALYZE)` of the writing statement, on a disposable database with as many eagles as production. |
| B2, B3 | In the databases: `pg_stat_activity` and `pg_stat_replication` on the primary, and the replay delay on the replica. |
| B4 | Add up its two parts: a wait of 0 to 250 ms, and the poll duration of section 4. |
| B5, B8, B9 | A CPU profile of the service while changes arrive. |
| B10 | The browser: the socket's frames, and a recording in the Performance tab. |

## 6. Symptom to stage

| What is seen | Look first at |
|---|---|
| Every board, on every pod, is late by about the same amount. | B3, then B2. |
| Changes arrive in bursts. | B2. |
| One board is slow to open; others are fine. | B7, for that board's statement. |
| Every board is slow to open, more so under load. | B6: the pool. |
| Boards are late only after a large change to the source data. | B1: the queue. |
| The service's CPU is high and the database is idle. | B9, then B5. |
| The frame arrives on time and the screen changes late. | B10. |
| Boards on one pod stopped changing. | B4: polling. `docs/07-monitoring-and-repair.md` section 4. |
| Many fetches, few updates sent. | B8: a high share of `unchanged`. |

`docs/07-monitoring-and-repair.md` section 4 is the procedure for wrong or old data. This document is for slow.
