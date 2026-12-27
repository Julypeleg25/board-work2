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

Answered (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong): eagles without an otter are the majority, and the existing service hides them from the
filter lists too.

- 213,609 eagles in INT. 160,356 have no otter id, and 77 more have an otter id with no otter row: 160,433
  eagles (75%) without a matching otter. The otter id is nullable and has no foreign key.
- The existing service builds its filter lists with an inner join from eagle to otter, so these eagles add
  nothing to the lists. Its main board uses a left join, so they are still shown.

Answered (owner, 2026-12-13): hiding them is a bug in the existing service. The join to otter was removed from the filter
options query here, so every selected eagle now adds its fang, tangle and tangle reason. The otter list itself
still shows only otters that exist. The existing service's "moose complexity" list is the tangle list here.

## 2. Are both `mooseCode` and `mooseCodes` filters needed?

**Where:** the `Filters` model in `packages/contract`, and the board filter SQL in the service.

The filter input accepts two fields that do the same thing: each takes a list of text values and matches eagles
whose moose code contains any of them. If a client sent both, an eagle would have to match both lists. Nothing in
this repo's client sends either one by name.

**To find out:** which of the two does the production client send?

**If only one:** remove the other from the contract; the loop in the service becomes a single condition.

**Answer:**
Answered (owner, 2026-12-13): only `mooseCodes` exists. `mooseCode` was removed from the contract, the GraphQL
schema and the service.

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
Answered (owner, 2026-12-13): log volume is not a concern. The service only calls the logging library, which
will be adapted in the actual repo. No limiter is needed in the service.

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

Not answered (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong): the reviewed charts have no migration job and no restart hook, and the existing
service is a normal rolling Deployment. The deployment pipeline is outside the reviewed repository, so who runs
the migrations, which services restart and in what order are still owner questions.

Answered (owner, 2026-12-13): the first production deployment is only the tables and triggers, next to the existing
service. The Board service is not running then, so no restart is needed. To be settled again before the Board
service goes live.

Answered (owner, 2026-12-13, from the team's Hasura notes): migrations run by themselves when the Hasura container starts,
in every environment, after a push to git. Folder names carry the creation time and set the order. A migration
that was already applied is not run again. If one fails, the new Hasura pod does not come up and the previous
pods keep serving. `hasura migrate status` shows per migration whether it is applied to the database, and
`hasura migrate apply --skip-execution --down --version <version>` marks one as not applied without running
its `down.sql`. Consequences for the kit: nobody applies migrations one at a time outside a local database,
an undo is a manual CLI action, and the normal way to change an installed kit is a new migration on top.

Changed (owner, 2026-12-15): a change to a migration is made by down and up: the migration is undone with its
`down.sql`, changed, and applied again. So every migration of the kit has a `down.sql` that removes exactly
what its `up.sql` creates (checked by comparing the two for all 14). Open: Hasura applies only `up` at
container start and never runs `down`, so the down step needs the Hasura CLI in each environment where
the migration is already applied. Who runs it for production is not decided.

Decided (owner, 2026-12-15): the down and up of a changed migration is done manually with the Hasura CLI,
for now at least. The kit does not generate change migrations.

## 5. Was the migration kit already applied to any environment?

**Where:** `migrations-opencode/board-kit/templates/board_tables/up.sql`.

`board.change_log_cleanup` was removed from the kit. An environment where an earlier copy of the kit was already
applied still has the table. It is harmless but unused, and the newer `board_tables/down.sql` no longer drops it.

Also: `migrations-opencode/herd-board-reviewable-migrations (1).zip` still contains the older migrations with
this table and must be rebuilt or deleted before anyone uses it.

**To find out:** has any environment (INT or other) received the kit? If so, add a one-off `DROP TABLE`.

**Answer:**
Answered (owner, 2026-12-13): yes, an earlier copy of the kit was applied to an environment that is not
production. That environment must be brought up to the current kit. Still to do: decide how (undo and re-apply
the whole kit, or a follow-up migration), covering at least the leftover `board.change_log_cleanup` table, the
change kinds renumbered to 0, 1, 2 and the changed trigger and maintenance functions.

Added 2026-12-13: the board tables changed shape, and `CREATE TABLE IF NOT EXISTS` does not change a table that
already exists. A follow-up migration for that environment must also:

- `board.eagle_sync_queue`: rename `queued_at` to `created_at`; add `updated_at`; add `queue_reason` (existing
  rows need a value, or drain the queue to empty first) with its check constraint.
- `board.eagle_row`: add `updated_at`. Add it with `DEFAULT now()` and switch the default to
  `clock_timestamp()` afterwards, so the table is not rewritten.
- `board.install_state`: add `created_at` and `updated_at`.
- `board.queue_eagles(text[])` became `board.queue_eagles(text[], text)`: drop the old one.

Undo and re-apply of the whole kit avoids all of these.

Added (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong): what INT has installed.

- Schema `board`: 5 tables (including `board.change_log_cleanup`, 1 row), 4 views, 18 indexes, 2 sequences,
  45 functions, 54 enabled source triggers.
- The change log holds kinds 0 and 3. The current kit only allows 0, 1 and 2, and the service stops polling on
  an unknown kind, so the old change-log rows must be deleted as part of the update.
- The initial build is marked complete with 213,609 flat rows, equal to the source eagle count.
- The actual repo has 17 Board migration folders, the latest a column rename. This kit has 16 templates.
  Not known: which column, and whether the 17 match the current kit.
- Where Hasura records applied migrations was not found, so it is not confirmed that all 17 ran on INT.
  `hasura migrate status` against INT answers it (see question 4).

Answered (owner, 2026-12-13): the 17th migration renames the moose column `isBlocked` to `isPrevented`, which is the
correct name. The names in the INT migrations are correct as far as the owner has seen. An agent working in
the actual repo must not rename anything there to match this kit; it only reports what does not match. This
repo still reads `isBlocked` and `moose_is_blocked`, so the names must be reconciled when the kit is adapted.

Answered (owner, 2026-12-13): only INT ran the old migrations; production never did. Decision: production gets a
clean set of migrations with only what is needed and the correct names from the start, not the 17 old folders.
INT therefore needs a one-time manual reset before the clean set is pushed: undo the old 17 with the Hasura
CLI, delete the old folders, then push. Still open: how long the Hasura pod's startup check allows in
production, because the initial build runs during pod start.

Added (INT analysis kit, read on INT 2026-12-14). Source for every "INT analysis kit" note in this file: a
second-hand reading of photographs of a Base64 copy of the answer file. Its checksum did not match, so
single digits and names may be wrong. Parts A to H of it match the kit's questions. Parts I to Z do not
match the kit's question numbers and are not used here unless said.

- Installed and not in the current kit: `board.change_log_cleanup` with its primary key and a single-row
  check. Missing on INT: the check on queue reasons, and the `queue_reason` column itself. The queue has
  five columns: row id, eagle id, time queued, failed attempts, retry time.
- 39 functions compared by name and argument count: one differs (one argument installed, two in the kit;
  this fits `board.queue_eagles`). Function bodies were not compared.
- Source triggers differ from the kit in a few rows (the count is unreadable; the 2026-12-13 audit counted
  54 where the kit has 57).
- Change log: 31,479 rows, 31,444 of kind 0 and 35 of kind 3, every operation an update, oldest row
  2026-12-09. Nothing deletes old rows.
- `board.install_state`: initial build completed 2026-12-09 17:11 UTC.
- 213,613 source eagles, 213,609 flat rows: four eagles have no flat row. No flat row lacks its eagle.
- The names file agrees with the kit: all 81 lookups found, no missing and no unknown key, three column
  keys null on purpose. All 15 source tables are ordinary tables, not partitioned.
- The checkout the agent read has 16 Board migration folders (versions 1793004489793 to 1793004489808)
  and no 17th. This contradicts the 2026-12-13 audit ("17 folders"). See question 21.

## 6. Not yet checked against a real primary and standby

Nothing in the list below has been run against a real PostgreSQL primary with a streaming standby. Check each
on the first real environment.

- The read database position query (`pg_control_checkpoint()` and `pg_last_wal_replay_lsn()`), which no longer
  needs the `pg_read_all_stats` role.
- Change polling by snapshot (`pg_current_snapshot()`), including a restart of the service while changes arrive.
- Shutdown while a row sync batch is running.
- The changed `board.delete_expired_change_log_rows` function.
- The load test end to end (needs Docker).

Added (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong), primary only:

- `wal_level` replica, `synchronous_commit` on, `synchronous_standby_names` empty: replication is
  asynchronous, so the standby can be behind and the read-position check is needed.
- `checkpoint_timeout` 300 s, `max_wal_size` 4096 MB, `max_wal_senders` 10.
- `pg_stat_replication` returned two rows with every selected column NULL. Two WAL senders are connected; the
  role used may not see their details, so lag was not measured.
- The migration role may execute the five functions checked and has USAGE on `board`. The role the service
  will use was not checked.
- The standby could not be reached: its identity, timeline, settings and lag are all still open.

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

Answered (owner, 2026-12-13): the 88 seconds includes `board_finish_build`. Nothing between the Hasura CLI and
the database cuts requests after about 60 seconds. No eagle count was set at which the pause stops being
acceptable (the owner answered "no" to this point; read here as "no limit defined").

Answered (owner, 2026-12-13): the 88 seconds was measured on INT, which has 213,609 eagles (INT audit), not
30,000. That is about 2,400 eagles per second, so the 340 per second and the 15 minute estimate above are
wrong: 300,000 eagles would take about 2 minutes if it stays linear.

Answered (owner, 2026-12-15): the whole install of the Board schema from nothing, build included, now takes
30 seconds. The 88 seconds above is the older measurement.

Measured (owner's timing table, 2026-12-15), with 213,613 eagles: removing the old Board (57 source
triggers, 45 functions, the schema) 22 ms; the 14 migrations before the build 0.46 s together, none above
0.11 s; `board_initial_build` 25.3 s; `board_finish_build` 4.2 s. Total 29.9 s. That is about 8,450 eagles
per second in the build, so 300,000 eagles would take about 36 s plus the finish step if it stays linear.
Answered (owner, 2026-12-15): this ran on INT. Not stated: whether source writes were arriving during
the build.

Consequence: the Board on INT was removed and installed again on 2026-12-15. What the INT analysis of
2026-12-14 says about the installed kit, the sync queue and the change log (questions 5 and 14) describes
the old installation. The new queue has the `queue_reason` column, so the next read of the queue by reason
answers question 14 directly.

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

Not answered (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong): the standby could not be reached. New fact: the primary's timeline is 3610. A
timeline grows by one on every promotion or point-in-time restore, so the history of this database changes
often, or did in the past. See question 13.

Closed (owner decision, 2026-12-24): the service no longer reads the system id or the timeline of either
database, and no read is refused for it (`throwIfWalSourceChanged` is removed). Nothing left to find out here.
What is lost: see question 13.

## 10. Does anything in production call `bankEagleIds`, `eagleIdsByMooseCode` or `eaglePlanningNames`?

These three GraphQL queries exist in the service (`packages/service/src/api/graphql/eagle-lookup.resolver.ts`,
with two repositories and their SQL under `packages/service/src/eagles/lookup/`). Nothing in this repo calls
them: not the client package, not the web app, not the load test.

**To find out:** does the real front end, or any other consumer, call them?

**If nobody does:** remove the resolver, both repositories, their SQL, the `eagleBankInputSchema` in the contract
and the three schema entries.

**Answer:**
Answered (owner, 2026-12-13): yes, the actual repo calls them. They stay.
Note: `searchEagleIds(ids, text)` was renamed here to `eagleIdsByMooseCode(eagleIds, mooseCodeText)`. The
caller in the actual repo must use the new query and argument names.

Added (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong): in the existing service the name `searchEagleIds` belongs to the main board subscription,
which returns eagle rows with display fields, not a list of ids. So it is not established that any caller
expects the id-only query that is named `eagleIdsByMooseCode` here. `bankEagleIds` (a distinct list of eagle
ids) and `eaglePlanningNames` (one eagle id in, three deduplicated name lists out) match what is built here.
Owner (2026-12-13): "now it's only mooseCodes". Read here as: the moose code search goes through the
`mooseCodes` filter of the board subscription, so nothing calls `eagleIdsByMooseCode`. Confirmed by the owner the same day:
the query, its SQL and its input schema were removed from the service and the GraphQL schema.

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
Answered (owner, 2026-12-13): yes, the board is one part of a bigger application. The cleanup code stays.
The client in this repo is a stand-in: the actual repo's client will be used, with adaptations.

## 12. What should `bankEagleIds` read, and should it use `elephantIds`?

**Where:** `packages/service/src/api/graphql/eagle-lookup.resolver.ts` (`fetchBankEagleIds`),
`eagleBankInputSchema` in `packages/contract/src/validation/board-query.schemas.ts`.

The name stays: "bank" is a domain word (there is a source table `herd.bankEagle`). Two things could not be
settled in this repo:

- The query returns eagle ids from the flat table `board.eagle_row`, which is built from `herd.eagle`. It never
  reads `herd.bankEagle`.
- The input accepts `elephantIds`, but the schema drops it before the query runs, so sending it changes nothing.

**To find out:** in the actual repo, which eagles does the bank query return (the same eagles as the board, or
a separate bank population)? Does the caller send `elephantIds` and expect it to narrow the result?

**If the bank is a separate population:** the query must read that source, not the flat table.
**If `elephantIds` is expected to work:** pass it through; otherwise remove it from the input.

**Answer:**
Not answered (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong). The audit says "bank" is a finder concept with no source-table entry in the actual
repo's `names.json`. This repo's local schema does have `herd.bankEagle`. Still to ask the owner: whether
that table exists in the real database and whether the bank query should read it.

Answered (owner, 2026-12-13): the bank query returns eagle ids only, from the board table, which is what it does now.
`elephantIds` was removed from its input.

## 13. How often does the database timeline change?

**Where:** `packages/service/src/database/change-log/database-change-monitor.ts` (`walSourceChanged`).

The INT primary reports timeline 3610. When the service sees the system id or timeline change, it stops polling
for changes for good and stays not ready until it is restarted.

**To find out:** what raises the timeline in INT and in production (failovers, restores, a managed database's
maintenance), and how often. Reading the timeline twice, a week apart, answers the second part.

Owner (2026-12-13): this, and how a failover happens, are questions for the DBA.

**If it is rare:** leave as is; a restart after a failover is acceptable.
**If it is frequent:** the service must follow a new timeline by itself (reset its positions and refetch
everything) instead of waiting for a restart.

**Answer:**

Not answered (INT analysis kit, 2026-12-14): one read only. Timeline 3610 from both the WAL file name and
the last checkpoint, at 2026-12-14 10:19 UTC, the same value as the 2026-12-13 photograph. The server is
PostgreSQL 14.7 and was not in recovery. The second read (2026-12-15 or later) was not taken. The role may
not list the timeline history files (`pg_ls_waldir` denied). The deployment files do not say whether INT is
a managed database, a failover cluster or a single server. No standby connection was given, so questions 6
and 9 have nothing new.

Changed (owner decision, 2026-12-24): the service no longer notices a timeline change and no longer stops
polling for one. After a failover it keeps running. Not checked: what a failover does to the one position
check that remains (question 28). If the new primary's WAL position is lower than the last one the service
recorded, reads keep waiting only until the next change is polled, which records a new position. Still a DBA
question: how often a failover happens.

## 14. Why are eagles in the sync queue in INT, and what empties it?

The INT sync queue held 10 rows in one read and 13 in another on 2026-12-13, the oldest from 09:58 that day.
The triggers queue an eagle only when one statement touches more eagles than the inline limit, or when the
inline sync failed. The queue is emptied only by the Board service, and no Board service is deployed there.

**To find out:** are there `board: sync of ... eagles failed` warnings in the INT database log? Is anything
emptying the queue today?

Owner (2026-12-13): there were no bulk updates on INT that day. That leaves a failed inline sync as the likely
reason, unless the installed, older kit queues in more cases than the current one.

**If the sync fails on real data:** that is a bug in the row sync to fix before anything else.
**If nothing empties the queue:** the flat rows of queued eagles are out of date until the service runs.

**Answer:**

Partly answered (INT analysis kit, 2026-12-14).

- The queue is growing: 52 rows for 21 eagles at 10:16 UTC, against 10 to 13 rows the day before. Oldest
  row 2026-12-13. No row has a failed attempt or a retry time, so nothing has tried to empty it.
- Nothing in the repository calls the drain or the cleanup, and `pg_cron` is not installed.
- The reason is still not known. The installed queue has no reason column and the agent cannot read the
  database log. The installed code queues in four cases: a statement above the inline limit, a lock that is
  held, an error in the inline sync, an error writing the change log. The first two write no warning. The
  inline limit is not overridden in the database.
- The installed functions still name the old column `isBlocked`. If the source column was renamed (question
  19), an inline sync that reads it fails and queues the eagle. This is a guess that fits the dates; it is
  not shown.
- The answer to D4 ("flat row last written: NULL" for all 21) proves nothing: the installed flat table has
  no `updated_at` column, so the kit's query returns NULL there.

Still needed: the INT database log lines that contain `board:`, with counts.

## 15. Do the two elephant links agree?

The link is stored twice: a varchar array on the elephant and a JSONB value on the eagle. The row sync reads
both (`db/board/11-board-row-sync.sql`) and already treats the eagle side as JSONB. The audit could not count
links present on only one side, because the questions sent assumed an array on both sides. The two are written
by separate per-entity writes, not in one transaction.

**To find out:** rerun the two counts with `jsonb_array_elements_text` on the eagle side.

**Answer:**

Answered (INT analysis kit, 2026-12-14): no, they do not fully agree.

- Eagle side: 213,613 eagles, every one a JSON array, 55,780 links. Elephant side: about 60,259 links
  (this number is damaged in the source), no NULL list.
- On the elephant only: 3,297 links. 3,261 of them name an eagle that does not exist; 36 name an eagle
  that exists and does not list the elephant.
- On the eagle only: 19 links. 16 name an elephant that does not exist; 3 name one that exists.
- 37 existing eagles differ between the two sides. None was in the sync queue at the read.
- The two sides are written by different writers in separate transactions.

Consequence: for those 37 eagles the board can show elephant ids and call signs that do not match. The
Board cannot repair this; it is source data. Owner decision: accept it, or have the source cleaned.

## 16. What runs the queue drain and the change-log cleanup before the Board service is live?

Both are single SQL functions (`board.sync_queued_eagles`, `board.delete_expired_change_log_rows`) that only
the Board service calls today. The first production deployment has no Board service.

Owner (2026-12-13): no scheduler is chosen yet. For the first checks, a small script that runs inside the
existing service (started from its entry file) is being considered. Two callers at once are safe for the queue:
the drain takes its rows with `FOR UPDATE SKIP LOCKED`.

**Answer:**

Not answered (INT analysis kit, 2026-12-14). Known so far: nothing calls either function today, `pg_cron`
is not installed, and the repository has two search services that read the same database; the one meant by
"existing service" connects with Knex on the PostgreSQL driver, with its own pool. Whether it already runs
anything on a timer, its pod count and its shutdown handling did not come back in a usable form.

Answered (owner, 2026-12-15): the existing service calls the drain and the other outside functions. It
already runs a poll interval, and it has 4 pods. For now the Board schema stands alone in the database, to
be tested under heavy updates; no Board service reads it yet.

Consequence: four pods call the drain and the cleanup at the same time. The drain is safe for that (it
takes rows with `FOR UPDATE SKIP LOCKED`). Still open: the user the service connects with (question 18).

Confirmed (owner, 2026-12-15): the existing service does not call the drain yet. The timer code has to be
added to it; it is part of the production kit.

## 17. How are the source tables written: by SQL statements, or by PostgreSQL logical replication?

**Where:** every Board trigger (`board_source_triggers`). All of them are statement-level triggers.

The kit instructions say the source tables "are filled by a replication". If that is PostgreSQL logical
replication, its apply process fires row triggers only, not statement triggers (PostgreSQL documentation,
logical replication architecture), so no Board trigger would fire for replicated changes. INT has change-log
rows, so something fires them there; it is not known that every write path does.

**To find out:** `SELECT count(*) FROM pg_subscription` on the primary, and which code or job writes each
source table.

**If logical replication writes a source table:** its triggers must become row-level, which is a redesign.

**Answer:**

Not answered (INT analysis kit, 2026-12-14). The part K that came back does not answer the kit's K1, K2,
K4 and K5 (subscriptions, writers, TRUNCATE or table swap). One number is usable: a source table shows
5,306,647 updates since 2026-11-15. The original answers to K1, K2, K4 and K5 are needed.

Partly answered (owner, 2026-12-15): the replicator is application code. It uses the Sequelize library and
bulk-creates the entities in pages, per database data version; it writes the pages that changed. So the
writes are ordinary SQL statements, not PostgreSQL logical replication, and statement triggers fire for
them. The redesign to row-level triggers is not needed for the replicator.

Consequences and what is still open:

- One page is one statement. If one page changes more than 200 eagles (`board.inline_limit()`), the whole
  page is queued instead of synced at once. Only rows whose Board columns really changed are counted. Open:
  the page size.
- This is a likely reason for the queued eagles of question 14, together with two pages that touch the
  same eagle at the same time (queued without a warning).
- Open: is the bulk create an upsert (`updateOnDuplicate`, one `INSERT ... ON CONFLICT DO UPDATE`), and
  how does the replicator remove an entity: `DELETE`, a soft-delete column, or `TRUNCATE` and reload?
  `TRUNCATE` fires no Board trigger.
- Open: is one page one transaction, or one data version one transaction? In the second case the Board
  locks of every eagle in the data version are held until it commits.
- Open: which of the 15 source tables the replicator writes, and what writes the others.

Answered (owner, 2026-12-15): a page holds 200 to 5,000 rows. The pages are in one transaction (read here
as: all pages of one data version share one transaction; to be confirmed). Entities are removed in bulk
too (read here as bulk `DELETE` statements, which fire the Board triggers; not `TRUNCATE`).

Answered (owner, 2026-12-15): all source tables are replicated tables. The replicator is their writer.
So question 17 is answered: every write to a source table is a bulk SQL statement from the replicator,
and the statement triggers fire for it.

Confirmed (owner, 2026-12-15): all pages of one data version share a single transaction.

Consequences:

- Every page that really changes more than 200 eagles is queued whole (`large_statement`), so under heavy
  replication the queue is the normal path, not the exception. The drain decides how far behind the flat
  rows are. One drain call takes 500 queue rows; the caller must call again at once while a call returns
  500, not wait for the next interval.
- Queue rows become visible to the drain only when the replicator's transaction commits.
- A page that changes 200 eagles or fewer is synced inside the replicator's transaction and takes one
  advisory lock per eagle, held until that transaction commits. Many such pages in one long transaction
  add up: these locks share PostgreSQL's lock table (`max_locks_per_transaction`), and when it is full the
  sync fails, is caught, and the eagles are queued as `sync_failed` with a warning. Not tested.
- While the replicator's transaction holds those locks, a drain call for the same eagles waits for it.
- To check in the heavy-update test on INT: the queue by reason, the age of the oldest queue row, and
  `board:` warnings.

Decided (owner, 2026-12-15): the inline limit stays 200. The two existing rules already send a large page
and a contended eagle to the queue. A limit of 0 was proposed and withdrawn.

The one case those rules do not cover: a single data version whose pages each change 200 eagles or fewer
but which together change many thousands. Its locks add up until the commit. On INT the change log shows
about 6,300 changed eagles a day in total, so an ordinary data version is far below that. To check in the
heavy-update test: `sync_failed` queue rows and `board:` warnings that say "out of shared memory". If they
appear, the fix is a lower limit for the replicator's database user, not a change to the kit.

## 18. Which database user will call the queue drain and the cleanup, and may it?

The kit has no `GRANT`. `board.sync_queued_eagles` and `board.delete_expired_change_log_rows` run with the
caller's rights: the caller needs USAGE on `board`, write access to the three Board tables and SELECT on the
source tables. The trigger functions are SECURITY DEFINER and do not have this problem.

**To find out:** the user the replicator connects with, and whether it is the user Hasura migrates with
(the caller is the replicator since 2026-12-17, see question 27).

**If it is another user:** either a grants migration (the role name must then be the same in every
environment), or make the two functions SECURITY DEFINER.

**Answer:**

## 19. Does the 17th INT migration rename the source column?

If `isBlocked` to `isPrevented` is a rename of the moose source column, undoing the 17 old migrations on INT
renames the real column back to the wrong name and breaks whatever reads it. Then the 17th must not be undone
with the others: it is not a Board migration and stays.

**Answer:**
Answered (owner, 2026-12-14): the 17th migration is not needed any more. It is applied on INT, and the clean
set uses `isPrevented` from its first migration, so the clean set has no rename migration. Nothing is undone
on INT (the clean set's first migration removes the old Board instead), so the rename is never reversed.
Still to read from INT by the analysis kit, for the names only: whether the renamed column is the source
column, the flat column, or both.

Done here (owner approved, 2026-12-15): unneeded code was removed from the kit. It is now 14 migrations.
Removed: the migration that removes an old Board, the health migration with its four views, the table
`board.install_state`, `board.defer_next_queued_eagle()`, `board.count_stale_rows()`,
`board.restore_after_source_replacement()`, the queue reason `change_log_failed`, the CHECK constraints
on the change log and the queue, the repeated checks in the two build migrations, and every
`IF NOT EXISTS`. Not run on a database yet. Open for go-live: the Board service has no table that says
the build is complete; if it must check that, something has to be added back.

Changed (owner, 2026-12-15): the clean set does not remove an old Board by itself. The migrations applied
on INT are deleted from Hasura first (the Board removed and the records deleted, with the Hasura CLI, one
time, on INT only). Then the new migrations are created and applied in full. So the clean set has no
removal migration: it installs on a database without a Board, which is what production is.

Not answered (INT analysis kit, 2026-12-14). The agent found no 17th Board migration in its checkout and no
later migration that renames the column, so it could not read what was renamed. The names file still maps
the old name. The installed functions still name the old column. The catalog rows of C2 are not readable in
the copy that came back. Needed: the readable output of C2, and where the 17th migration folder is.

Answered (owner, 2026-12-15): none of that is needed. The only requirement is that the name is right from
the beginning: every migration of the clean set uses `isPrevented`, never `isBlocked`. The replacement is
done in the kit before any migration is made. The 17th folder does not have to be found.

Still needed for the render: the names file must map the key to the real column name as it is in the
database now. The kit checks at render time that the column exists.

Done here (owner, 2026-12-15: "only use isPrevented"): the name was replaced everywhere in this repo: the
kit (names file key `moose.isPrevented`, flat column `moose_is_prevented`), the local database scripts,
the service, the contract, the GraphQL filter and the tests. The filter values `BLOCKED`, `NOT_BLOCKED`
and the type `BlockedState` were not changed; see question 20. The analysis kit keeps both names on
purpose: it describes the rename on INT.

## 20. Which filter name does the real client send: `isBlocked` or `isPrevented`?

The GraphQL schema, the contract and the service here use `isBlocked` (`schema.graphql`,
`board-query.schemas.ts`, `board-filters.sql.ts`, `query-dependencies.constants.ts`). "The wrong name must not
appear anywhere" covers the database for certain; whether it covers the API is the client's contract.

**Answer:**

Partly answered (INT analysis kit, 2026-12-14): the client's subscription and the existing search service's
filter both still use `isBlocked`. The new name is reported in the Hasura schema only. So the API name today
is `isBlocked`. Owner decision still needed: does the Board API keep `isBlocked` for the client, or does the
client change to `isPrevented` together with the Board service?

Answered (owner, 2026-12-15): only `isPrevented` is used. The Board API filter is now `isPrevented`; the
real client must send that name. Still open: the filter's values are `BLOCKED`, `NOT_BLOCKED` and `EMPTY`
and its type is `BlockedState`. Are those the client's words too, or must they change as well?

## 21. Hasura start: several pods at once, and the INT reset window

- If two Hasura pods start together, do both try to apply the same migration? The Board migrations would then
  fail in one of them on a lock timeout and that pod restarts. Not verified.
- INT reset: between "undo the old 17" and "push the clean set", any Hasura pod that restarts with the old
  folders applies the old 17 again, including the initial build.
- Does Hasura start cleanly when the database records migrations whose folders were deleted?

**Answer:**

Not answered (INT analysis kit, 2026-12-14). `hasura migrate status` was not run: no runnable command
reached the agent. Hasura's own record (`cli_state` in `hdb_catalog.hdb_version`) holds 17 versions under
`default`, each with the value `false`; as far as is known that value is the "dirty" flag, so `false` means
applied cleanly. The checkout has 16 Board folders, and some recorded versions have no folder in it. So
either the checkout is behind what was deployed to INT, or INT already runs with a recorded version that has
no folder. Needed: which branch or commit holds the 17th folder, and the output of `hasura migrate status`.
The Hasura image, the pod checks, the pod count and the startup time allowed did not come back in a usable
form (question 23 too).

Partly answered (owner, 2026-12-15): Hasura is v2.47.0. Its metadata database is the same database as the
source tables. Production runs 2 Hasura pods.

Consequence: with 2 pods the first point above is a real case, not a rare one. Until it is tested, every
migration of the clean set must be safe when two pods run it at once: take one Board advisory lock first,
then do nothing if its work is already there. Still open: whether the image is a `cli-migrations` image,
the rollout strategy (can both new pods start together), and the startup time the pod checks allow.

Answered (owner, 2026-12-15): the migrations apply correctly through Hasura on INT. The record and status
questions for INT are closed by that. Two pods applying at once is still not tested.

Answered (owner, 2026-12-17): the image is a `cli-migrations` image; the owner supplied its start script. What
the script does, in order: starts a temporary server (metadata API only, event processing off), runs
`hasura-cli metadata apply`, then `hasura-cli migrate apply --all-databases`, then `metadata reload`, stops the
temporary server and starts the real one. The script runs under `set -e`, so a failed migration ends the
container before the real server starts. It takes no lock of its own and never runs a `down.sql`.

What follows for the Board kit:

- **Two pods at once: the script does not prevent it.** Both run `migrate apply` on the same list. The kit's
  migrations use plain `CREATE`, each in one transaction, so the second pod fails on "already exists" (or waits
  on the first one's locks and then fails), exits and is restarted; on the restart it finds the migrations
  recorded. Not verified: whether two CLIs writing Hasura's migration record at the same moment can lose an
  entry. If one is lost, that pod fails on the same migration at every start until the record is set by hand
  (`hasura migrate apply --version <V> --skip-execution`). Still needed: the rollout strategy (can two new pods
  start together) or one test with two pods on INT.
- **The pod checks must allow the build time.** The real server does not listen until every migration ended.
  `HASURA_GRAPHQL_MIGRATIONS_SERVER_TIMEOUT` (30 seconds) bounds only the start of the temporary server, not the
  migrations. But a startup or liveness check that gives up earlier than the initial build takes (25 seconds on
  INT, unknown in production) kills the container in the middle; the build rolls back as a whole and starts
  again at the next start, without end. Needed: the startup and liveness check settings of the Hasura pods in
  production, and the expected build time there.
- **Metadata is applied before the migrations.** Metadata that names a `board` table is applied while that
  table may not exist. This is accepted unless `HASURA_GRAPHQL_DISALLOW_INCONSISTENT_METADATA=true` is set; with
  it set, the container fails before any migration runs. The kit adds no metadata for the Board; it matters only
  if the metadata folder still names objects of the earlier Board (instructions, step 3, point 4). Needed: is
  that variable set in any environment?

## 22. GIN index tuning is not in the kit

`db/board/21-board-source-index-tuning.sql` sets `fastupdate = off` on five GIN source indexes and empties
their pending lists. The kit creates its GIN indexes with the default (`fastupdate = on`) and does not touch
existing ones. Decide: set it on the indexes the kit creates, or leave it out for good.

**Answer:**

## 23. Does anything outside the `board` schema depend on it in INT?

Hasura metadata that tracks a Board table, a view, a permission, another service's query. The undo of the old
migrations drops the schema; tracked tables would leave Hasura with inconsistent metadata.

**Answer:**

Answered (owner, 2026-12-15), on whether Hasura metadata names the Board: "we have to create it". Read here
as: the metadata names nothing of the `board` schema today. Not clear: whether Board tables are meant to be
tracked in Hasura. Nothing in the first deployment needs it: the existing service calls the drain with its
own database connection.

## 24. Production kit, state on 2026-12-15

The kit in `migrations-opencode/board-kit` is complete as a package: 14 migrations, the agent's instructions, the
documents it leaves in `docs/board/` of the actual repo (install, checks, change, remove, reference, problems),
and the maintenance timer for the replicator (question 27). Still open:

- **Run locally, not yet on INT.** On 2026-12-15 the rendered kit was run on a local PostgreSQL 14.13 with PostGIS
  3.4.3 (`migrations-opencode/board-kit-test`, 15 steps, all passed): the check before, the 14 `up.sql` files, the
  check after, source writes through Sequelize (`bulkCreate` plain, with `updateOnDuplicate` and with
  `ignoreDuplicates`; `update`, `save`, `upsert`, `increment`, `destroy`; transactions with commit and
  rollback; 10 connections writing at once), the maintenance timer, the change-log cleanup, the 14 `down.sql`
  files and a second install. After every step the flat rows were equal to a full recomputation. The
  one-transaction removal script of instructions step 10 (way C) was run as well. Not covered: the INT schema
  itself (the local source tables are a copy by description), the Hasura CLI, a database user that is not a
  superuser, and production data volumes.
- **Question 18 is not decided.** The kit grants nothing. It requires the replicator's database user to be
  the user Hasura uses, or a member of that role, and the agent stops if it is not (instructions, step 4).
- **Other environments.** An environment that still has the earlier Board fails at `board_schema` once it receives
  the new commit. The agent asks which environments those are (instructions, step 3, question 4).
- **Two Hasura pods starting together** are still untested (question 21).
- **Shape of the replicator is assumed:** TypeScript, one Knex connection for each reality in its main file,
  code in the same repository. The agent stops if any of these is not so.

## 25. Does the replicator ever TRUNCATE a source table?

The Board has triggers for INSERT, UPDATE and DELETE only. A TRUNCATE of a source table does not reach it: in the
local test, after `TRUNCATE` of the policy table 400 flat rows still said `has_policy = true` until
`CALL board.rebuild()` ran. In Sequelize this is `Model.truncate()` or `destroy({ truncate: true })`.
If the replicator never does this, nothing is needed. If it does (for example a full reload of a table), the Board
needs a statement trigger for TRUNCATE that queues the affected eagles, or a rebuild after each reload.

## 26. Which isolation level do the replicator's transactions use?

The flat-row sync works only under READ COMMITTED. In the local test a Sequelize transaction opened as
REPEATABLE READ or SERIALIZABLE still committed its source write, and every eagle it touched went to the queue with
reason `sync_failed` and a PostgreSQL warning; the drain then synced them. So nothing is lost, but if the
replicator always writes that way, every change is delayed by the drain interval (5 seconds) and the warning is
logged for every statement. Sequelize uses the database default (READ COMMITTED) unless `isolationLevel` is set.

## 27. The service is connected to a read replica: what runs the queue drain and the cleanup?

Known (owner, 2026-12-17): the database connection of the service points to a read replica. Nothing can write
there, so the service cannot call `board.sync_queued_eagles` or `board.delete_expired_change_log_rows`.
`service/board-maintenance.ts` in the kit cannot work as it is. This replaces the assumption in questions 16
and 18. Without a drain, eagles queued as `large_statement`, `eagle_locked` or `sync_failed` are never synced and
the flat rows stay wrong; without the cleanup, `board.change_log` grows without limit.

The drain and the cleanup must run on the primary. Options, not decided:

1. **`pg_cron` on the primary.** The database maintains itself; `board-maintenance.ts` is removed from the kit.
   Needs: is `pg_cron` installed or allowed in production? Its shortest interval is 1 minute before version 1.5
   and 1 second from 1.5.
2. **A second connection from the service to the primary**, used only for the two calls, with a user that has
   only `EXECUTE` on them (the functions become `SECURITY DEFINER`). Needs: may the service hold a connection to
   the primary at all?
3. **The replicator calls the drain** after its pages. Needs a change in the replicator's code.
4. **Through Hasura** (tracked functions as mutations, called by the service). Puts a maintenance call on the API.

Also to confirm: the service then reads `board.eagle_row` and `board.change_log` from the replica, so what it
shows is behind by the replication delay plus the drain interval. What is the usual delay?

**Decided (owner, 2026-12-17): option 3.** The replicator runs the drain and the cleanup. It runs all the time,
as one instance. The kit now ships `replicator/board-maintenance.ts` (Knex, the same timer as before; a
Sequelize version was made and dropped the same day, see below) instead of `service/board-maintenance.ts`; instructions steps 4 and 8 and the documents name the
replicator. The kit test ran with the new file on 2026-12-17: 15 of 15 passed. Options 1, 2 and 4 are dropped.

Still to confirm in the actual repo (the agent asks in step 4 and stops if not so):

- the replicator's code is in the repository that holds the Hasura migrations;
- its database user is the one Hasura migrates with, or a member of that role (question 18);
- `knex` is one of its dependencies and its main file has one Knex connection for each reality.

Consequence: when the replicator is stopped, nothing drains. Nothing new is queued either, but rows already in
the queue stay out of date until it runs again.

**Added (owner, 2026-12-17): three realities.** The replicator's main file has an `init()` function and one Knex
connection for each reality (`'0'`, `'1'`, `'2'`; today used by the replication monitors). Each reality has its
own database and its own Hasura pod; all Hasura pods apply the same migrations folder. So:

- The replicator starts one timer for each reality in `init()`, on that reality's Knex connection, with one
  switch for each reality and the reality in every error line. The kit's timer file is the Knex version.
- The kit's instructions have a section "Realities": the commands against Hasura and the database (steps 3, 6, 9,
  10, 13, 14) run once for each reality, and the push of step 12 is allowed only after the earlier Board is
  removed from every reality.
- A separate task file for the actual repo moves the timer that is in the existing service today to the
  replicator: `migrations-opencode/BOARD_TIMER_TO_REPLICATOR.docx` (source
  `board-kit-docx-build/timer-to-replicator.md`).
- The kit test ran with the Knex timer on 2026-12-17: 15 of 15 passed. It tests one database, not three.

Not known:

- Whether the monitor's Knex connections point to the primary of each reality and use a database user that may
  write to the Board. Both task files make the agent check this and stop if not.
- Whether INT has all three realities, and whether the Board is installed in each.
- The monitor connections use the Knex default pool. A long drain holds one of its connections; whether the
  monitors need all of them is not known.
- All three realities build the Board at the same time after a push if their Hasura pods restart together. The
  replicator is then blocked on all three for the build time.

**Corrected (owner, 2026-12-17): the replicator is not one instance.** There are several kinds of replicator, and
many pods of each kind. Every pod runs the same `init()`. A timer started in `init()` therefore runs in every pod
where its switch is on, times three realities. That is safe (both functions skip rows another session has
locked), but the number of drains running at once equals the number of such pods, and the kit test covered only
two drains at once. Not decided: in which pods the switch is on. Options: one kind of replicator (the one with
the fewest pods), or a deployment of its own with one or two pods that runs no replicators. Needed: the pod
count of each kind, and whether a pod can start with no replicators to execute.

Done in this repo's service (owner decision, 2026-12-26): the service no longer drains the queue or cleans the
change log, and no longer connects to the primary. Removed: `EagleRowSync`, `ChangeLogCleanup`, the write pool
and `HERD_PG_PRIMARY_URL` (with the rule that the two URLs differ). The service is read-only and has one
database URL, `HERD_PG_URL`.

- Kept: the three queue gauges (`eagles_bff_eagle_row_sync_queued_rows`, `..._failed_rows`,
  `..._oldest_non_failed_row_age_seconds`). `EagleSyncQueueMonitor` reads `board.eagle_sync_queue` from the
  replica every 5 seconds (`packages/service/src/database/eagle-sync-queue/`). They show whether the
  replicator's drain keeps up; the service cannot act on them.
- Local runs: `npm run board:maintain:local` (`scripts/local-board-maintenance.mjs`) stands in for the
  replicator's timer on the local primary. Without it nothing drains or cleans locally.
- Found: the local database was installed from an older Board SQL. Its `board.eagle_sync_queue` has `queued_at`
  where `db/board/10-board-tables.sql` and the gauge query have `created_at`, so the three gauges are NaN
  locally until the Board is reinstalled. Not a difference in production as far as known. **To check in the
  actual repo:** the column name in the installed table.
- Not changed: `loadtest/deploy/docker-compose.yml` still passes `HERD_PG_PRIMARY_URL` to the service, which
  ignores it. The stale integration specs still set it as well.

## 28. Does the service keep a connection to the primary, and how many read replicas does it read from?

Found (WAL review, 2026-12-24): question 27 says the service's database connection points to a read replica.
The service code still opens two pools on `HERD_PG_PRIMARY_URL`: the change monitor pool and the write pool
(`ChangeLogCleanup`, `EagleRowSync`). The change monitor reads `pg_current_wal_insert_lsn()`, which fails on a
replica. All the WAL position code (required position, the wait loop, `read_database_lagging`, the WAL source
check) exists to make a replica read wait for what the primary has already reported.

**To find out:**

- May the service connect to the primary at all (read only, for change polling)?
- Does the read URL lead to one replica, or to several behind one address?

**If no primary connection and one replica:** poll `board.change_log` on the replica. A read after a poll
already sees what the poll saw, so the WAL position code can be removed.
**If no primary connection and several replicas:** poll on a replica and use its replay position
(`pg_last_wal_replay_lsn()`) as the required position; the wait loop stays.
**If a primary connection is allowed:** the WAL code stays as it is.

Either way: `ChangeLogCleanup` and `EagleRowSync` in the service duplicate what the replicator now runs
(question 27, option 3). Not decided whether they are removed from the service.

Partly answered (owner, 2026-12-24): the change poll and the queries will not run on the same replica. So a
position check between them is needed and the "one replica" option is dropped. Still open: whether the service
may connect to the primary.

Done (owner decision, 2026-12-24): the WAL position code is removed from the service except for one check.

- Removed: the position type and its comparison, the system id and timeline check, the "database source
  changed" error and the liveness failure for it, the position passed along with every change notification,
  the position each board query and each entity version kept so it never read an older state than before, and
  the position `eaglesByIds` waited for.
- Kept: the change monitor remembers the primary's WAL position of its last poll that found changes
  (`getLatestChangeLsn`). Before every query, the fetcher asks the replica whether it has replayed that
  position, retries for up to `WAL_POSITION_RETRY_TIMEOUT_MS`, then fails with `read_database_lagging`
  (`packages/service/src/database/database-query-fetcher/database-query-fetcher.ts`,
  `packages/service/src/database/wal/wal-lsn.queries.ts`). Without it, a board refetched from a replica that
  has not replayed the change stays wrong until the next change to that board.
- Not changed: the change monitor still polls the primary. If no primary connection is allowed, the monitor
  moves to a replica and records `pg_last_wal_replay_lsn()` instead; the check in the fetcher stays the same.
- Known gap, accepted: a query can now return an older state than the previous query of the same board
  returned, if it lands on a replica that is further behind but has replayed the last polled change. The next
  change corrects it.

Changed (owner decision, 2026-12-24, later the same day): the change monitor polls the replica, not the
primary, and records the replica's replay position (`pg_last_wal_replay_lsn()`) as the position the queries
wait for. Its pool now uses `HERD_PG_URL`. This replaces the "Not changed" point above.

- Found on the local standby (PostgreSQL 14.13): on a replica `pg_current_snapshot()` returns an empty list of
  running transactions (primary `15264:15287:15264`, standby `15264:15296:` at the same moment). The old poll
  query used that list, so on a replica it would have lost every change whose transaction was still running at
  a poll and committed later.
- The poll now reads every `board.change_log` row from the oldest transaction that was running at the previous
  poll, and reports each row once by its `sequence`
  (`packages/service/src/database/change-log/read-change-log.ts`). Checked locally: a change held in a
  transaction for 5 s while the stream ran reached the open board 0.3 s after its commit.
- Cost: while one transaction stays open on the primary, every poll reads again all change-log rows written
  since it started. **To find out:** how long the replicator's longest transaction runs, and how many
  change-log rows are written in that time.
- Still on the primary: `ChangeLogCleanup` and `EagleRowSync` (`HERD_PG_PRIMARY_URL`). If the replicator runs
  both (question 27), they and the primary URL can be removed from the service.
  Removed on 2026-12-26, see question 27.
- Not checked: several replicas behind one address. The monitor keeps one connection, so it stays on one
  replica until it reconnects. If it reconnects to a replica that is further behind, some changes are reported
  twice; none is lost.

Removed (owner decision, 2026-12-25): the last position check is deleted. The fetcher runs each query straight
away; the monitor records no position. Removed with it: the wait loop and its timeout, `read_database_lagging`,
the wait-duration metric (`eagles_bff_required_position_wait_duration_seconds`), the replica position query
file and the cluster spec that tested the wait. Nothing in the service reads a WAL position any more. This
replaces the "Kept" point and the "records the replica's replay position" sentence above.

- Assumption, accepted (owner): the replicas stay within a few milliseconds of each other, so a refetch that
  follows a poll reads a replica that already has the polled change.
- If the assumption does not hold: a refetch that lands on a replica behind the monitor's replica returns the
  rows it returned before, so nothing is sent and that board shows the old data until its next change. Nothing
  is logged. This has not been observed; it cannot be reproduced locally, where there is one replica.
- **To find out (DBA):** the replay lag of each replica, normal and worst case (`replay_lag` in
  `pg_stat_replication` on the primary), and whether `HERD_PG_URL` leads to one replica or to several.
- **If the lag is a few milliseconds or there is one replica:** nothing to do.
  **If a replica can be tens of milliseconds or more behind:** put the check back (poll records
  `pg_last_wal_replay_lsn()`, the fetcher compares before each query), or refetch again on the next poll.

## 29. Does a client's `eaglesByIds` request reach the same service pod as its WebSocket?

Found (WAL review, 2026-12-24): a card's new version is pushed on the WebSocket (`entityVersionChanges`); the
client then asks for the card's content with the `eaglesByIds` query. The service makes that query wait until
its replica has reached the position at which the version was read, but that position is kept in the memory of
one pod. If the query reaches another pod, there is no such wait and the client can receive content older than
the version it was just told about.

**To find out:** how many service pods run, whether the real client sends `eaglesByIds` on the WebSocket or by
HTTP, and if by HTTP whether the route keeps a client on one pod.

**If it can reach another pod:** the pod-memory position does not protect this case. The client must compare
the version in the returned card with the announced one and ask again, or the check moves elsewhere.

Changed (owner decision, 2026-12-24): the pod-memory position for entity versions is removed, so the pod no
longer matters. `eaglesByIds` waits for nothing, like every other query (question 28, 2026-12-25). The client does
not compare the returned version with the announced one (owner: not needed). In this repo's client the query
goes on the WebSocket (`packages/client/src/transport/herd-api.ts`).

Known gap, accepted: the version query and the content query can land on different replicas. If the version
was read from a replica that is ahead of the last polled change and the content from one that is not, the card
shows the older content with the newer version until that eagle changes again or the card is refetched.

## 30. How many ids does a real board selection hold?

Asked 2026-12-26. Who can answer: the team that owns the INT client (what a board sends as `selection`).

The service used to keep one copy of a selection for all the queries of a board (`SharedBoardSelections`).
That class is removed (owner decision, 2026-12-26). Each shared query now keeps its own copy of its selection.

Measured locally with this repo's web client: opening one board creates 1 board query and 12 count queries on
the same selection, so the pod holds 13 copies of that selection instead of 1. The contract sets no upper
limit on the number of ids in a selection.

**If selections hold tens of ids:** nothing to do.

**If selections hold thousands of ids:** memory per open distinct board grows by about 12 times the selection
size. Put the sharing back, or put an upper limit on selection size in the contract.

Owner answer (2026-12-26): a selection can become large. The sharing will probably be put back
(restore `SharedBoardSelections` and its gauge from git history, commit 625672e). Not decided yet; the owner
decides on 2026-12-27.
