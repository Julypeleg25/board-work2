# Where the time goes

Read this before you measure anything, and before you try to make anything faster.

A user's complaint is always one of two: **"the board took long to open"** or **"I changed something and the
board showed it late"**. Each is a chain of stages. This document walks both chains and says for every stage:
what limits it, how to measure it, and what it looks like when that stage is the slow one.

**No number in this document was measured.** Every limit below is a constant or a setting read from the
code. How long each stage really takes, on real data, is not known yet: see section 5.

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
  queue (`docs/02-board-database.md` 5.4).
- **What limits it.** The cost of `board.write_eagle_rows` for the affected eagles. The per-eagle lock never
  makes a statement wait: when another transaction is syncing one of its eagles, the statement's eagles go
  to the queue (`eagle_locked`).
- **If the eagles were queued:** the drain runs every second and takes 500 at a time, so a statement of
  10,000 eagles needs at least twenty runs. A row that failed waits 2 seconds, doubled for each further failed
  attempt, at most 5 minutes.
- **How to measure.** The trigger's share of a statement: `EXPLAIN (ANALYZE)` of the writing statement on a
  disposable database shows the time of each trigger by name. The queue: `board_db_sync_queue_oldest_waiting_seconds`,
  `board_db_sync_queue_rows` and `board_db_sync_queue_failed_rows`, set after each run of the drain.
- **Slow looks like:** the replicator's pages take longer than before the Board was installed; or the oldest
  waiting row's age grows. That age counts only rows that never failed; rows that failed are counted apart
  and wait for their retry.
- **Not measured today:** the time the trigger adds to a writer in production. The service has no metric
  for it, since it runs in the writer's session.

### B2. Commit

- **What happens.** The change-log row becomes visible to others only when the writer's transaction commits.
- **What limits it.** How long the replicator keeps its transaction open after the statement. A page of
  many statements that commits at the end delays every change in it until that end.
- **How to measure.** In `board.change_log`, `changed_at` is the moment the row was written, inside the transaction and before
  its commit. Compare it with the
  time the row was first read. `pg_stat_activity` on the primary shows open transactions and their age.
- **Slow looks like:** changes arrive in bursts, all at once, with a regular gap between bursts.

### B3. The replica

- **What happens.** The API service reads a replica. A change exists for it only when the replica has
  replayed it.
- **What limits it.** Replication delay. The service does not control it.
- **How to measure.** On the replica: `SELECT now() - pg_last_xact_replay_timestamp()`. On the primary:
  `pg_stat_replication`.
- **Slow looks like:** every board on every pod is late by the same amount, and every metric of the API
  service looks healthy. **The service cannot see this delay.**

### B4. The poll

- **What happens.** `DatabaseChangeMonitor` reads the change log, waits 250 ms after the read ended, and
  reads again.
- **What limits it.** Up to 250 ms of waiting, plus the poll itself. A poll reads every row since the oldest
  transaction that was open at the previous poll, so one long transaction on the primary makes every poll
  larger until it ends. The poll's statements time out after 5 seconds.
- **How to measure.** `eagles_bff_database_change_poll_duration_seconds`;
  `eagles_bff_database_change_polls_total` by `status`.
- **Slow looks like:** the poll duration climbs steadily and then drops at once (a long transaction ended);
  or polls fail, and then `/readiness` is 503 and after 10 seconds the clients are disconnected.

### B5. Matching the change to queries

- **What happens.** Each change-log row is matched to the live queries it can affect, by keys and then by
  changed fields (`docs/04-board-api-service.md` section 4). It runs in the process, with no I/O.
- **What limits it.** The number of rows in the poll times the queries registered under their keys.
- **How to measure.** There is no metric. A CPU profile of the service shows it under
  `notifyImpactedQueries`.
- **Slow looks like:** this stage is rarely slow by itself. What it does wrong is match too much: see B8.

### B6. Waiting to start

Two waits can come before the SQL runs.

- **A fetch of the same query is already running.** The change only marks the query out of date; the new
  fetch starts when the running one ends (`docs/04-board-api-service.md` 5.2). The wait is at most one fetch.
- **No free connection.** The read pool has 8 connections for each pod (`HERD_PG_MAX_CONNECTIONS`). A ninth
  fetch waits, up to 10 seconds (`HERD_PG_ACQUIRE_TIMEOUT_MS`), then fails and is retried a second later.
- **How to measure.** `eagles_bff_active_read_connections` against the pool size, and
  `eagles_bff_pending_read_acquisitions`.
- **Slow looks like:** pending acquisitions above zero for more than a moment. Then the cause is either slow
  statements (B7) or more distinct boards than the pool can serve. `eagles_bff_active_shared_queries` says how
  many distinct queries the pod runs.

### B7. The SQL

- **What happens.** One statement over `board.eagle_row`, in a read-only transaction.
- **What limits it.** The plan and the data. The statement timeout is 30 seconds
  (`HERD_PG_STATEMENT_TIMEOUT_MS`). A board returns at most 10,000 eagles (`HERD_BOARD_RESULT_LIMIT`).
- **How to measure.** `eagles_bff_query_fetch_duration_seconds` by `query` and `status`. **It includes the
  wait for a connection of B6**, so read it together with the pending acquisitions. For one statement:
  `EXPLAIN (ANALYZE, BUFFERS)` with the real parameters.
- **Slow looks like:** the fetch duration of one `query` is high while pending acquisitions are zero.

### B8. Compare

- **What happens.** The new result is compared with the last one. An equal result is not sent.
- **What limits it.** The size of the result; the comparison walks both.
- **How to measure.** `eagles_bff_shared_query_fetches_total` by `outcome`.
- **Slow looks like:** not slow, but wasteful: a high share of `unchanged` means stage B5 matched changes
  that could not alter the result, and stages B6 and B7 ran for nothing.

### B9. Send

- **What happens.** The whole result is handed to every subscriber of the query and written to its socket.
  A client that reads slower than results arrive gets only the newest (`docs/04-board-api-service.md` 5.4).
- **What limits it.** The size of the result, times the subscribers.
- **How to measure.** `eagles_bff_subscription_updates_sent_total` by `kind` counts them;
  `eagles_bff_shared_query_result_items` gives the size in items. **There is no metric for the time it
  takes, nor for bytes.** A CPU profile shows serialisation.
- **Slow looks like:** the event loop is busy while the database is idle.

### B10. The client

- **What happens.** The message crosses the network, the client parses it and draws the board.
- **What limits it.** The client's code and the size of the result.
- **How to measure.** In the browser: the socket's frames with their times, and a recording in the
  Performance tab. **To fill in the actual repo:** the real client's own measurements, if it has any.
- **Slow looks like:** the frame arrives promptly and the screen changes late.

## 3. Opening a board

### A1. Connect

A WebSocket connection and the `graphql-ws` handshake. `eagles_bff_websocket_connections_opened_total` counts
them. A pod that could not poll for 10 seconds closes its sockets with code 1013 (`docs/04-board-api-service.md` 3.4).

### A2. Subscribe

GraphQL checks the shape, zod checks and converts the input, the query is brought to its normal form and its
key is computed. In the process, no I/O, no metric.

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

**While change polling is down, no first fetch starts.** A board opened then shows nothing until polling
returns or the socket is closed after 10 seconds.

## 4. Which metric covers which stages

| Metric | Covers | Leaves out |
|---|---|---|
| `eagles_bff_shared_query_refresh_duration_seconds` | From the service learning of a change until the query is current again: B6, B7 and B8, including a second fetch when changes kept arriving. | B1 to B4 before it; B9 and B10 after it. |
| `eagles_bff_query_fetch_duration_seconds` | One read: the wait for a connection and the SQL. B6 in part, and B7. | Everything else. |
| `eagles_bff_database_change_poll_duration_seconds` | One poll. Part of B4. | The 250 ms between polls. |
| `board_db_sync_queue_oldest_waiting_seconds` | The queued path of B1. | The inline path, and rows that failed before. |

**No metric covers the whole chain.** The refresh duration is the nearest, and it starts only after the poll
has read the change.

## 5. What cannot be measured today

Each of these is a stage with no number. The performance suite (`performance/README.md`) measures the first
two rows: its `change-latency` scenario times the whole chain from the end of a source write to the client,
and reports the write itself apart. The others still need a new metric or a measurement in production.

| Stage | What is missing |
|---|---|
| The whole chain | The time from a source write to the client receiving the result. It needs a test that writes a source row and times its arrival on a socket. |
| B1 | What the trigger adds to the replicator's statements, on data of production size. |
| B2, B3 | How long the replicator keeps a transaction open, and the replica's delay. Neither is a metric of the service. |
| B4 | The time a change-log row waits between becoming visible on the replica and being read. |
| B5 | The time spent matching. |
| B9 | The time and the bytes of sending a result. |
| B10 | Everything on the client. |
| Every stage | The real numbers. Nothing here was measured. |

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
| Boards on one pod stopped changing. | B4: polling. `docs/09-operations.md` section 4. |
| Many fetches, few updates sent. | B8: a high share of `unchanged`. |

`docs/09-operations.md` section 4 is the procedure for wrong or old data. This document is for slow.
