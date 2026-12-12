# Open questions for production / the actual repo

Questions, dilemmas and concerns that cannot be settled in this repo. Each one needs an answer from production
or from the actual repo before the related code is changed. Add new ones at the end; write the answer under the
question when it is known.

## 1. Should filter options include eagles that have no otter?

**Where:** `packages/service/src/board/filter-options/filter-options.sql.ts`

The filter options query builds the lists a user can filter by (otters, fangs, tangles, tangle reasons) from the
eagles in the current selection. It joins each eagle to its otter with a plain `JOIN`, so an eagle whose
`otter_id` is empty, or points to an otter that no longer exists, is dropped before the lists are built.

Example: a selection has 100 eagles, 5 with no otter. If one of those 5 is the only eagle with fang "X", then "X"
is missing from the fang filter list although the eagle is on the board. The user can see it but cannot filter to it.

**To find out:** does every eagle in production always have an otter? Does the current production service also
hide these eagles from the filter lists?

**If yes to hiding:** leave as is, so the new service behaves like the old one.
**Otherwise:** change `JOIN` to `LEFT JOIN`.

**Answer:**

## 2. Are both `mooseCode` and `mooseCodes` filters needed?

**Where:** the `Filters` model in `packages/contract`, and the board filter SQL in the service.

The filter input accepts two fields that do the same thing: each takes a list of text values and matches eagles
whose moose code contains any of them. If a client sent both, an eagle would have to match both lists. Nothing in
this repo's client sends either one by name.

**To find out:** which of the two does the production client send?

**If only one:** remove the other from the contract; the loop in the service becomes a single condition.

**Answer:**

## 3. Does the production logging library limit repeated log lines?

**Where:** every retry loop in the service (change polling, row sync, change-log cleanup, read database check,
entity version fetch, shared query fetch).

The service now logs every failure directly, with no "still failing" summary and no "recovered" line. During a
database outage that is about one line per second for each failing loop, plus one per second for each open board
whose fetch is failing.

**To find out:** does the production logging library rate-limit or deduplicate repeated messages?

**If not:** add a limit there, or bring back a small limiter in the service.

Note: there is no log line when an outage ends. The signal is the metric
`eagles_bff_database_change_polling_available` going back to 1.

**Answer:**

## 4. Is restarting the service after the initial build (or its undo) acceptable?

**Where:** `migrations-opencode/board-kit/templates/board_initial_build/up.sql` and `down.sql`.

The initial build writes every flat row without writing change-log rows, and its undo truncates the flat rows.
A running service is not told about either, so it keeps showing the results it already has until other changes
arrive. The service used to have a "missed changes" path for this; it was removed as unlikely-case code, together
with the `board.change_log_cleanup` table that signalled it.

**To find out:** will the service ever be running while the initial build or its undo runs? If so, is a restart
afterwards acceptable?

**If not acceptable:** the build needs another way to tell a running service to refetch everything.

**Answer:**

## 5. Was the migration kit already applied to any environment?

**Where:** `migrations-opencode/board-kit/templates/board_tables/up.sql`.

`board.change_log_cleanup` was removed from the kit. An environment where an earlier copy of the kit was already
applied still has the table. It is harmless but unused, and the newer `board_tables/down.sql` no longer drops it.

Also: `migrations-opencode/herd-board-reviewable-migrations (1).zip` still contains the older migrations with
this table and must be rebuilt or deleted before anyone uses it.

**To find out:** has any environment (INT or other) received the kit? If so, add a one-off `DROP TABLE`.

**Answer:**

## 6. Not yet checked against a real primary and standby

Nothing in the list below has been run against a real PostgreSQL primary with a streaming standby. Check each
on the first real environment.

- The read database position query (`pg_control_checkpoint()` and `pg_last_wal_replay_lsn()`), which no longer
  needs the `pg_read_all_stats` role.
- Change polling by snapshot (`pg_current_snapshot()`), including a restart of the service while changes arrive.
- Shutdown while a row sync batch is running.
- The changed `board.delete_expired_change_log_rows` function.
- The load test end to end (needs Docker).

## 7. Deferred to the actual repo (decided, listed so they are not forgotten)

- Authentication and authorization: none in this repo.
- Metrics: to be connected to the production metrics service.
- Logging: to go through the production logging library.
- Tests: the unit and integration tests in this repo are out of date with the code.

## 8. How long does the initial build stop source writes, and is that acceptable?

**Where:** `migrations-opencode/board-kit/templates/board_initial_build/up.sql`, then `board_finish_build/up.sql`.

The initial build locks all eleven source tables against writes (reads continue) and fills `board.eagle_row` in
one transaction. Production has about 30,000 eagles and the number can grow fast.

Why it stops writes: Hasura runs a migration in one transaction. The source triggers are already installed when
the build runs, so without the table locks a source write would still wait, on the flat row or the per-eagle lock
the build holds until it commits, and the two could deadlock. The table lock is the same wait, made explicit and
deadlock-free. Writes can only continue if the build commits in small batches, which Hasura cannot do.

Not measured: the build has never been timed at 30,000 eagles or more. It takes the locks with a 5 second lock
timeout, so on a busy table it fails at once instead of queueing.

Growth matters less than it looks: the build runs once. Afterwards the triggers keep rows current one eagle at a
time. Size only matters again for a full rebuild or a reinstall.

**To find out:**
- Time the build on a copy of production data (or synthetic data at 30,000 and at 300,000 eagles).
- What write pause is acceptable in production, and is there a maintenance window?
- Does Hasura or a proxy in front of the database enforce a statement or request timeout shorter than the build?

**If the pause is too long:** build in batches that commit. Either a script run in autocommit after the
migrations (needs direct database access), or a migration that only queues every eagle in
`board.eagle_sync_queue` and lets the running service's row sync fill the table, with readiness held back until
the queue is empty.

**Answer:**
Partly answered (owner, 2026-12-11): the initial build currently takes 88 seconds, at about 30,000 eagles. That
is roughly 340 eagles per second, so about 15 minutes at 300,000 if it stays linear. Decision so far: keep the
single-transaction build. Still open: whether the 88 seconds includes `board_finish_build`, whether anything
between the Hasura CLI and the database cuts requests after about 60 seconds, and the eagle count at which the
pause stops being acceptable.

## 9. After a database failover, does the standby report the same timeline as the primary straight away?

The service names the database history it follows by system id plus timeline. The primary's timeline comes from
its current WAL file name; the standby's comes from `pg_control_checkpoint()`, which is the timeline of its last
restartpoint. Every read is refused with "Database WAL history is not current" unless the two match
(`packages/service/src/database/database-query-fetcher/database-query-fetcher.ts`, `throwIfWalSourceChanged`).

Not verified: after a failover the standby may keep reporting the old timeline until its next restartpoint
(minutes, by `checkpoint_timeout`). If so, a service that restarts after the failover would fail every read for
that long while readiness still says ok, because readiness does not compare the two.

**To find out:** on a real primary and standby, promote, restart the service, and compare the two timelines over
the first minutes.

**If they differ for a while:** read the standby's timeline from its replay position instead (for example
`pg_walfile_name` is not allowed in recovery, so `pg_stat_wal_receiver.received_tli` or
`pg_control_recovery()` need checking), or hold readiness until they match.

**Answer:**

## 10. Does anything in production call `bankEagleIds`, `searchEagleIds` or `eaglePlanningNames`?

These three GraphQL queries exist in the service (`packages/service/src/api/graphql/eagle-lookup.resolver.ts`,
with two repositories and their SQL under `packages/service/src/eagles/lookup/`). Nothing in this repo calls
them: not the client package, not the web app, not the load test.

**To find out:** does the real front end, or any other consumer, call them?

**If nobody does:** remove the resolver, both repositories, their SQL, the `eagleBankInputSchema` in the contract
and the three schema entries.

**Answer:**

## 11. Is the board ever unmounted while the page stays open?

The client package has code whose only job is to end everything cleanly when the board is torn down while the
page keeps running: `HerdApi.dispose` and its `disposed` flag and `abort` signal, `subscribeUntilDisposed`,
the `streams` and `executions` sets and the memoised `dispose` in `packages/client/src/transport/herd-socket.ts`,
the `stopped` flag and the retry-timer map in `createHerdSocket`, and `dispose` on `SubscriptionSet` and
`EagleVersionSubscriptionSync`.

In this repo the board is provided at the application root, so it is torn down only when the page closes, and
none of that code matters.

**To find out:** in the real front end, is the board mounted and unmounted inside a longer-lived page (a
micro-frontend, a lazy route that destroys its providers, a shell that swaps applications)?

**If it is never unmounted:** remove the dispose-time handling and keep only closing the socket.

**If it is:** keep it.

**Answer:**
