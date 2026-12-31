# Open questions for production / the actual repo

Questions, dilemmas and concerns that cannot be settled in this repo. Each one needs an answer from production
or from the actual repo before the related code is changed. Add new ones at the end; write the answer under the
question when it is known.

## 1. Should filter options include eagles that have no otter?

**Where:** `packages/service/src/board/sql/filter-options.sql.ts`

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

Also: `migrations-opencode/herd-board-reviewable-migrations (1).zip` contained the older migrations with
this table. It was deleted from the repository on 2026-12-29 (commit `b09e7f1`).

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
- The change log holds kinds 0 and 3. The current kit only allows 0, 1 and 2, so the old change-log rows must be deleted as part of the update.
  (Update 2026-12-29: the service no longer stops polling on an unknown kind. It passes the row on and no
  query reacts to it.)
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

- Change polling by snapshot (`pg_current_snapshot()`), including a restart of the service while changes arrive.
- Shutdown while a row sync batch is running.
- The changed `board.delete_expired_change_log_rows` function.
- The load test end to end (needs Docker).

Added (INT audit, 2026-12-13, reconstructed from photographs so single digits may be wrong), primary only:

- `wal_level` replica, `synchronous_commit` on, `synchronous_standby_names` empty: replication is
  asynchronous, so the standby can be behind. The read-position check this once justified was removed on
  2026-12-25 (question 28).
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

Not measured: the build has never been timed at 30,000 eagles or more. It takes the locks with a 30 second lock
timeout, so on a busy table it fails after 30 seconds instead of waiting without end.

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

**Status: closed on 2026-12-24.** The code this question is about no longer exists. The text below is kept as
history.

The service used to name the database history it followed by system id plus timeline. The primary's timeline
came from its current WAL file name; the standby's came from `pg_control_checkpoint()`, which is the timeline
of its last restartpoint. Every read was refused with "Database WAL history is not current" unless the two
matched (`throwIfWalSourceChanged`, now removed).

Not verified at the time: after a failover the standby may keep reporting the old timeline until its next
restartpoint (minutes, by `checkpoint_timeout`). If so, a service that restarted after the failover would have
failed every read for that long while readiness still said ok.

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

These three GraphQL queries exist in the service (`packages/service/src/api/graphql/resolvers/eagle-lookup.resolver.ts`,
with two repositories and their SQL under `packages/service/src/eagles/lookup/`). Nothing in this repo calls
them: not the client package, not the web app, not the load test.

**To find out:** does the real front end, or any other consumer, call them?

**If nobody does:** remove the resolver, both query files, their SQL and the three schema entries.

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

**Where:** `packages/service/src/api/graphql/resolvers/eagle-lookup.resolver.ts` (`fetchBankEagleIds`),
the `EagleBankInput` type in `packages/service/src/api/graphql/graphql-input.types.ts` and in `schema.graphql`.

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

**Status: no longer affects the service (2026-12-24).** The service does not read the timeline and keeps
running after a failover. What stays open is the DBA question of how often a failover happens. The text below
is kept as history.

The INT primary reports timeline 3610. The service used to stop polling for changes for good, and stay not
ready until restarted, when it saw the system id or timeline change (`walSourceChanged`, now removed).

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
polling for one. After a failover it keeps running. The one position check that remained then was removed on
2026-12-25 (question 28), so a failover cannot make reads wait. Still a DBA question: how often a failover
happens.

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
  Moved (owner decision, 2026-12-28): the three gauges, `EagleSyncQueueMonitor` and its folder are removed
  from the service. The kit's timer file (`migrations-opencode/board-kit/replicator/board-maintenance.ts`) now
  reads the queue after every drain and hands `queuedRows`, `failedRows` and `oldestWaitingSeconds` to a
  third argument of `startBoardMaintenance`; the replicator records them as its own metrics (kit
  instructions, step 4 question 9 and step 8). The warning the service logged when failed rows first appeared
  is gone; `failedRows` above zero is the signal instead.
  - **To check against the actual repo:** is the old timer file (two arguments) already in the replicator?
    If yes, it must be replaced by the new file and its call given the third argument; the kit's
    `timer-to-replicator.md` still describes the old file and was not changed.
  - **To find out:** how the replicator records a gauge, and under which three metric names.
  - Not run: the kit test of the timer (`board-kit-test/kit.spec.mjs`, needs a database). The load test's
    health check no longer looks at the queue, only at change polling.
- Local runs: `npm run start:board-db` runs the two jobs on the local primary (the earlier
  `npm run board:maintain:local` script is removed). Without it nothing drains or cleans locally.
- Found: the local database was installed from an older Board SQL. Its `board.eagle_sync_queue` has `queued_at`
  where `db/board/10-board-tables.sql` and the gauge query have `created_at`, so the three gauges are NaN
  locally until the Board is reinstalled. Not a difference in production as far as known. **To check in the
  actual repo:** the column name in the installed table.
- Update 2026-12-29: nothing passes `HERD_PG_PRIMARY_URL` to the service any more. Its last use was the
  old load test, removed on 2026-12-31.

**Decided (owner, 2026-12-29): `board-db` replaces the replicator timer.** The new service
`packages/board-db` owns the board migrations, the queue drain and the change-log cleanup. It runs as one
instance and handles the three realities itself, named `opr`, `drl` and `sim`
(`HERD_BOARD_DB_PRIMARY_URL_OPR`, `_DRL`, `_SIM`). There is no leader election. The earlier decision of
2026-12-17 (option 3, the replicator runs them) no longer holds, and the kit file
`replicator/board-maintenance.ts` is superseded. The whole kit (`migrations-opencode/board-kit`, its test and
its documents) was removed from this repository the same day.

**Removed again (owner, 2026-12-31: "the kit was temp, we will use only the new service and library from now on").**
The whole folder `migrations-opencode` is deleted: the kit, its Word files and zip, the timer document and the
kit test. The board SQL is now written only in `packages/board-db/sql/migrations`
(`packages/board-db/docs/10-board-sql-migration-procedures.md`). The small tool that writes Word files was kept as
`tools/docx/docx-writer.mjs`. Everything else is in the git history before this date. Later entries that name
the kit describe the state before the removal. Open after it: a Word file that tells the agent in the actual
repo how to use the service and the library, and how the SQL gets the actual names without the kit's render.

**Corrected (owner, 2026-12-29, later the same day): the kit is back.** The owner asked for the last kit to be
restored, with its maintenance timer, as the record of what was implemented in the actual repository, and for
everything else in `migrations-opencode` to be deleted (commits `c95500c` and `b09e7f1`). The folder now holds
only: `board-kit/`, `board-kit-docx/`, `board-kit.zip`, `BOARD_TIMER_TO_REPLICATOR.docx`, the six build files in
`board-kit-docx-build/`, and `board-kit-test/`. The docx files and the zip were rebuilt from the kit folder, and
the kit test passed 15 of 15 on a local PostgreSQL 14.

What this leaves open:

- **The repository has two copies of the Board SQL:** the kit templates and `packages/board-db/sql`. They have
  not been compared. A change to one is not in the other.
- **Two designs for the maintenance exist side by side:** the kit puts the timer in the replicator; `board-db`
  runs it as one instance. The decision above (`board-db` replaces the replicator timer) was not withdrawn.
  Which one the actual repository moves to is the owner's decision.
- **`BOARD_TIMER_TO_REPLICATOR.docx` describes the timer without the queue-state argument** that the kit's
  timer file got on 2026-12-28. It moves the file that is in the existing service as it is.
- **Deleted with the rest:** the analysis kit, whose follow-up answers (`docs/board-analysis-answers-2.md`) had
  not come back, the question documents, and `migrations-opencode/DECISIONS.md`. All are in git history before
  commit `b09e7f1`.
- **Discussed and not built:** one true-or-false environment variable for the timer, turned on in one config
  yaml, and an environment variable for the change-log retention.

## 28. Does the service keep a connection to the primary, and how many read replicas does it read from?

**Current state (2026-12-25):** the service connects only to `HERD_PG_URL`, with a read pool and a change
monitor pool. It has no primary connection and reads no WAL position. The entries below are the history, in
order; the last one ("Removed") is what the code does now. Still open for the DBA: the replay lag of each
replica, and whether `HERD_PG_URL` leads to one replica or to several.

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
- Kept (removed on 2026-12-25, see "Removed" below): the change monitor remembers the primary's WAL position of its last poll that found changes
  (`getLatestChangeLsn`). Before every query, the fetcher asks the replica whether it has replayed that
  position, retries for up to `WAL_POSITION_RETRY_TIMEOUT_MS`, then fails with `read_database_lagging`
  (`packages/service/src/database/database-query-fetcher.ts`,
  `packages/service/src/database/wal/wal-lsn.queries.ts`). Without it, a board refetched from a replica that
  has not replayed the change stays wrong until the next change to that board.
- Not changed: the change monitor still polls the primary. If no primary connection is allowed, the monitor
  moves to a replica and records `pg_last_wal_replay_lsn()` instead; the check in the fetcher stays the same.
- Known gap, accepted: a query can now return an older state than the previous query of the same board
  returned, if it lands on a replica that is further behind but has replayed the last polled change. The next
  change corrects it.

Changed (owner decision, 2026-12-24, later the same day): the change monitor polls the replica, not the
primary, and records the replica's replay position (`pg_last_wal_replay_lsn()`) as the position the queries
wait for (the position was dropped on 2026-12-25, see "Removed" below). Its pool now uses `HERD_PG_URL`. This
replaces the "Not changed" point above.

- Found on the local standby (PostgreSQL 14.13): on a replica `pg_current_snapshot()` returns an empty list of
  running transactions (primary `15264:15287:15264`, standby `15264:15296:` at the same moment). The old poll
  query used that list, so on a replica it would have lost every change whose transaction was still running at
  a poll and committed later.
- The poll now reads every `board.change_log` row from the oldest transaction that was running at the previous
  poll, and reports each row once by its `sequence`
  (`packages/service/src/database/change-log/fetch-change-log.ts`). Checked locally: a change held in a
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
(restore `SharedBoardSelections` and its gauge from git history, commit 625672e). Not decided yet. No decision was
recorded on 2026-12-27; the code has no `SharedBoardSelections` as of 2026-12-29.

## 31. Do the text filters receive `%`, `_` or an empty text from the real client?

Asked 2026-12-27. Who can answer: the team that owns the INT client.

The `remark`, `clan` and `mooseCodes` filters run as `LIKE '%text%'` with the text as given
(`board-filters.sql.ts`). Two consequences:

- `%` and `_` in the text act as wildcards, not as literal characters.
- An empty text (`remark: ""`) becomes `LIKE '%%'`. That keeps every eagle that has a remark and drops every
  eagle whose remark is NULL, so an "empty" filter still filters.

**If the old service behaves the same way:** leave as is.

**If the text must be literal, or an empty text must mean "no filter":** escape the two characters in the
service and treat an empty text as an absent filter in the contract normalisation.

Owner answer (2026-12-27): the user must be able to search for `%` and `_`, and an empty text is no filter.
Done the same day: the service escapes `%`, `_` and `\` in the searched text, and the contract's
`filtersSchema` drops an empty `remark`, an empty `clan` and empty entries of `mooseCodes`.

## 32. Is there one service deployment per `herdEnvironment`?

Asked 2026-12-27. Who can answer: the team that deploys the service in INT.

Every board, count and filter-options query carries a required `herdEnvironment`. The service validates it and
makes it part of the shared-query key, but no SQL reads it. Two boards that differ only in `herdEnvironment`
run as two separate queries with the same result.

**If each environment has its own database and deployment:** all clients of a pod send the same value, so
nothing is lost. The field can stay in the API and be left out of the key, or stay as is.

**If one deployment serves several environments from one database:** the results are not separated by
environment today, and the service needs to know which column separates them.

Owner answer (2026-12-27): it does not matter for now. Left as is.

Removed (owner decision, 2026-12-28): `herdEnvironment` no longer exists. It is gone from the GraphQL inputs
(`BoardQueryInput`, `BoardCountQueryInput`, `FilterOptionsQueryInput`), the `HerdEnvironment` enum, the
models, the shared-query key, the client and the web launcher. A request that still sends the field is rejected
as an unknown field. **To check against the actual repo:** the real client must stop sending `herdEnvironment`
when this version is deployed.

Added (owner instruction, 2026-12-28, later the same day): `characterType` is required on six request paths.
`HerdMode` / `herdMode` was a wrong name for the original `CharacterType` and is gone. The values are the
original ones: `OPERATIONAL`, `FLYING_DRILL`, `NOT_FLYING`, `EMPLOYMENT`, `TRAINING`.

- It is required on `board`, `boardCount`, `boardFilterOptions` (inside the query input), `eaglesByIds`,
  `entityVersionChanges` (an argument of the stream, fixed for the life of the stream; the mutation
  `updateEntityVersionSubscriptions` does not repeat it) and `bankEagleIds`.
- `eaglePlanningNames` takes only the eagle id.
- **What it does today:** it is validated, and on the three board paths it is part of the shared-query key,
  so two boards that differ only in character type are two shared queries running the same SQL. No SQL reads
  it and it selects no database. The service has one `HERD_PG_URL` and no notion of a reality.
- **Not verified, because the original source is not in this repository:**
  1. That the original service takes `characterType` on each of these six paths, and its exact position in
     each input.
  2. Whether the original uses it to select data (a column, a schema or a database). If it does, the SQL here
     is missing that condition and boards of different character types show the same eagles.
  3. The mapping from the earlier names to the original values (`ACTIVE` to `OPERATIONAL`, `FLIGHT_PRACTICE`
     to `FLYING_DRILL`, `GROUND_PRACTICE` to `NOT_FLYING`, `RANGING` to `EMPLOYMENT`, `LEARNING` to
     `TRAINING`) is by position only. No code relies on it: an earlier name is rejected, not translated.
  4. "Text search within supplied entity ids" is taken here to be a board query with `selection.eagleIds` and
     the search box filter `filters.mooseCodes`. It carries `characterType` like every board query. Whether
     the original has a separate search operation is not known.
  5. The load test still sends `herdMode: 'ACTIVE'` to the lab baseline API, whose schema is not here.

Owner answers (2026-12-28):

- The original has a **separate text search operation**. The board query with `selection.eagleIds` and
  `filters.mooseCodes` is not it. This service does not have that operation yet; it is not built until the
  questions under A are answered.
- The original takes `characterType` on each of the six paths.

**Questions to answer from the original service source** (asked 2026-12-28):

A. The text search operation

1. What is its name, and is it a query or a subscription?
2. What are its arguments, with exact names and types? Where does `characterType` sit?
3. How are the entity ids supplied (argument name, which kind of id, is there a maximum)?
4. Which fields does the text search in, and what is the match rule (contains or starts with, case, several
   words)?
5. What does it return (ids or whole entities, in which order, is there a limit)?

B. What the original does with `characterType` after receiving it

6. On each of the six paths, follow `characterType` from the resolver down to the repository. Where does it
   end: in a SQL condition (which column, which values), in the choice of a table, schema or connection, in a
   call to another service, or nowhere?
7. Is the answer to 6 the same on all six paths?

C. Its position on the other paths

8. Entity fetch by ids: argument name and position.
9. Entity change subscription: is `characterType` given once for the stream, or with every list of ids?
10. Bank lookup: is it inside the input object or a separate argument?
11. Board, count and filter options: is it inside the query input, beside `selection`?

D. The client

12. Does the client hold one `characterType` for the whole app, or can two open boards have different ones?
13. Where does the client get it from (the user picks it, the address, the login)?
14. Do saved queries store it?

E. Reality

15. How does a request carry the reality (argument, header, a separate address)?
16. What does the reality do in the original: choose a database, change SQL, or nothing?
17. Is there any rule in the original that derives `characterType` from the reality, or the reverse?

Owner answers to questions 1 to 17 (2026-12-28). The answers were written with the earlier names; here
`herdMode` is written as `characterType`.

- **1 to 5, the eagle-code search.** It is `searchEagleIds`, a subscription, missing in this service. Its input
  is `EagleCodeSearchInput { eagleIds: [String], text: String, characterType: CharacterType! }`. `eagleIds` are
  public eagle ids, with no known maximum. It searches `moose.code` with a case-sensitive `LIKE` (contains),
  where `%` and `_` stay wildcards, with no word splitting, after a keyboard conversion whose implementation
  is missing. It returns the matching eagle ids only, with no visible order or limit.
- **6 and 7, what the original does with it.** Nothing reads it in SQL on any path: the board paths keep it in
  the normalized request, the search and `eaglesByIds` repositories get only ids and text, the change
  subscription keeps it in its context, the bank lookup accepts it and does not use it, and
  `eaglePlanningNames` has no such input. No path selects a table, schema or database with it. Whether an
  authorization or header consumer outside the inspected code reads it is not verified. This settles point 2
  of the list above: the SQL here is not missing a condition.
- **8, entity fetch.** `characterType` and the eagle ids sit together inside one request object. Here they are
  two separate arguments of `eaglesByIds`.
- **9, entity changes.** It is given once, when the subscription is established with its id list, not with
  every update. The original has no watch and unwatch mutation; this service has one.
- **10, bank.** Inside the bank input object, as here.
- **11, board, count and options.** Inside the board request. The original returns the three results from one
  operation and has no nested `selection`; this service has three operations.
- **12 to 14, client.** The board builder reads the shared value once when it creates the request. Not known:
  whether two open boards can hold different values, where the value finally comes from, and whether saved
  boards store it.
- **15 and 16, reality.** The environment selects a configured client endpoint and is not a GraphQL argument.
  The board wrapper sends board, bank and by-id calls to the local client. The server uses its one configured
  database connection.
- **17, mapping.** A historical mapper gives reality `0` the first value, `1` the second and `2` the third
  (`OPERATIONAL`, `FLYING_DRILL`, `NOT_FLYING` by position). It never produces the last two values, and no
  reverse mapping exists. This service does not use it.

**Owner decisions for `searchEagleIds` here (2026-12-28):**

- It sends a new list of ids when the data changes, like the board subscriptions.
- `%` and `_` are ordinary characters, as in the board filter `mooseCodes`. This differs from the original.
- `eaglesByIds` keeps its two arguments, and `entityVersionChanges` keeps its watch and unwatch mutation.

**`searchEagleIds` was built on 2026-12-29, as a first try.** Owner answers that day:

- An empty `text` is not supposed to arrive; if it does, the search returns every given eagle, as if there were
  no text filter.
- The keyboard conversion runs in the server, as in the original. It converts English to Hebrew.

How it is built: the search is a board query with `selection.eagleIds` and the filter `mooseCodes`, so it shares
the board's SQL conditions, live updates and query sharing. It returns the matching ids sorted by id.

**Built on an assumption, the owner should confirm each one against the original:**

- **The keyboard conversion is not implemented in this repo (owner, 2026-12-29).** The service calls
  `convertToHebrewKeyboard(text)` in `packages/service/src/eagles/lookup/hebrew-keyboard.utils.ts` before
  matching. Here that function returns the text unchanged. The actual repo has the real function: there the
  call must point at it. Until then a search typed in the English layout finds nothing. The owner keeps the
  name `convertToHebrewKeyboard`; the actual repo supplies its implementation.
- **A missing or empty `eagleIds`** returns no ids, like an empty board selection. Confirmed by the owner
  on 2026-12-29.
- **Eagles without a moose** are returned only when the text is empty, because a text is matched against the
  moose code. Changed on 2026-12-30 with the board, see question 46 row e.
- **The result shape** is a list of id strings (`[String!]!`), and `eagleIds` is declared `[String!]` where the
  original declares `[String]`.

## 33. Can a client open `entityVersionChanges` twice on one WebSocket?

Asked 2026-12-27. Who can answer: the team that owns the INT client.

The schema says "one stream per socket" and the service assumes it. If a client opens a second stream on the
same socket, the second replaces the first: the entities watched through the first are never released, and
closing the streams throws inside the service.

**If the client never does this:** leave as is.

**If it can happen (for example a re-subscribe before the old stream is completed):** reject the second
subscription with a GraphQL error, or close the first stream when the second opens.

Owner (2026-12-27) asked how a client could do this at all. Three ways, all on the client side:

- Two parts of the application each subscribe to the stream.
- A part subscribes, is destroyed and created again (a route change, a development double mount) and the first
  subscription is not cancelled.
- The client re-opens the stream after an error and its "subscribe" for the new stream reaches the service
  before its "complete" for the old one.

Checked the same day: the stand-in client in this repo cannot do the first two. It opens the stream in one
place only (`packages/client/src/effects/herd-streams.ts`, `eagleViewActions`), with `switchMap`, which cancels
the old stream before opening the next. The third is possible but unlikely.

The real client is a different code base, so its answer is still needed: question 35, part D.

Recommendation, not decided: reject the second subscription with a GraphQL error. It is about three lines in
`addVersionStream`, and it turns a silent leak into an error the client sees at once.

Answered (owner, 2026-12-27): the client never opens a second stream on one socket, so nothing is added to the service for it.

Update 2026-12-29: a bug hunt reproduced the third way against the real application. The error thrown on
close is not caught anywhere, so it ended the whole service process and dropped every client. On the owner's
instruction to fix the crash, `addVersionStream` now closes the socket's previous stream when a new one opens
(one line, commit `4535ceb`). Nothing is needed from the client.

## 34. Should `eaglePlanningNames` list a wolf that has no hawk?

Asked 2026-12-27. Who can answer: whoever knows the old service's result for this query.

The query joins eagle to wolf to hawk with inner joins (`eagle-planning-names.queries.ts`). A wolf that hunts
the eagle but has an empty `hawkIds` is therefore missing from `wolfNames`.

**If the old service also lists only wolves that have a hawk:** leave as is.

**If every linked wolf must be listed:** change the hawk join to a LEFT JOIN.

Owner answer (2026-12-27): list every linked wolf. Done the same day: the hawk join is a LEFT JOIN.

## 35. How does the real client use the Board API?

Asked 2026-12-27. Who can answer: the agent or the team working in the actual repo, by reading the real
client's code.

The real client already exists. The client in this repo (`packages/client`) is a stand-in, so every statement
about "the client" in this document was checked against the stand-in only. The service is tuned for the way the
stand-in behaves. Each part below names what the service does and what must be known about the real client.

**How to answer.** Quote the real code, with file path and line numbers. Do not describe it from memory and do
not guess. If something is not in the code, write "not found". Names in this document are this repo's names;
report the real names next to them and rename nothing.

**A. Connection**

1. Which WebSocket library and protocol does the client use (the service speaks `graphql-transport-ws`, the
   protocol of the `graphql-ws` package)?
2. How many WebSockets does one browser tab open to the Board service: one for everything, or more?
3. What does the client send in `connection_init` (token, user, anything else)?
4. Does the client send pings? At which interval, and what does it do when no pong arrives?
5. After the socket closes, when does it reconnect (delays, upper limit, any close code after which it stops)?
6. After a reconnect, does it open all its subscriptions again at once? How many is that for a normal user?

**B. Operations**

7. The exact GraphQL document of every operation the client sends to the Board service: `board`, `boardCount`,
   `boardFilterOptions`, `entityVersionChanges`, `updateEntityVersionSubscriptions`, `eaglesByIds`,
   `bankEagleIds`, `eaglePlanningNames`. Include the selected fields and the variable names.
8. Is each of `eaglesByIds`, `bankEagleIds` and `eaglePlanningNames` sent on the WebSocket or by HTTP?
9. Does the client call any operation that is not in the list above?
10. Names changed in this repo that the client must follow: the filter `isPrevented` (question 20), the filter
    `mooseCodes` (question 2), `eagleIdsByMooseCode` removed (question 10). For each: what does the client
    send today?
11. Still open from question 20: the values `BLOCKED`, `NOT_BLOCKED`, `EMPTY` and the type name `BlockedState`.
    What does the client send?
12. Which fields of the `board` result does the client read (`eagleIds`, `groups`, `rootGroupIds`, counts)?
    The result carries `total` and `limitedCount` (the number of eagles actually returned; the limit is the
    `HERD_BOARD_RESULT_LIMIT` environment setting, default 10,000, and is not sent). Owner, 2026-12-27.
    Anything the service sends and the client never reads can be removed.

**C. Boards, counts and filter options**

13. How many boards can be open at once (the stand-in allows 10)?
14. When does the client subscribe to `board` and when to `boardCount`? In the stand-in an open board uses
    `board` and a closed, saved board uses `boardCount`. Opening one board there created 1 board query and 12
    count queries (question 30).
15. When does it subscribe to `boardFilterOptions`, and when does it unsubscribe: when the filter panel closes,
    or when the board closes?
16. When the user changes a filter, a sort or a grouping, does the client close the old subscription and open
    a new one at once, or does it wait (debounce)? How long?
17. Each `board` event carries the complete result, not a difference. Does the client expect that? What does
    it do with the result: replace it in the store, or compare it with the previous one?
18. How many ids does a selection hold: typical and largest (question 30)?
19. The service returns at most 10,000 items per board. Does the client show more than that anywhere, or page?

**D. Eagle versions and eagle content**

20. In how many places does the client subscribe to `entityVersionChanges`, and can two be open on one socket
    at the same time (question 33)? Quote the subscribing code.
21. How does the client tell the service which eagles to watch: the ones on screen only, or all eagles of the
    board? How many at once, typical and largest?
22. How often does it call `updateEntityVersionSubscriptions` while the user scrolls, and with how many ids
    per call? Is there a delay or a merge of calls?
23. When a version arrives, what does the client do: fetch that eagle at once with `eaglesByIds`, or collect
    ids and fetch them together? How many ids per `eaglesByIds` call at most?
24. After a reconnect, does it fetch every eagle it holds again, or only the ones on screen?
25. Does it keep eagle content for eagles that left the screen? How many, and when does it drop them?
26. When `eaglesByIds` does not return an eagle that was asked for, what does the client do?

**E. Errors**

27. Which error codes does the client read (`BAD_USER_INPUT`, `INTERNAL_SERVER_ERROR`, others)? What does it do
    for each: retry, show a message, close the board?
28. Does it read the WebSocket close code or reason? Which values matter to it?

**Answer:**

## 36. The real client's performance changes: what was the code before them?

Asked 2026-12-27. Who answers: the agent working in the actual repo, on the branch the owner names.

Owner (2026-12-27): an agent in the actual repo changed the real client to make it faster. The work was done by
recording performance, then changing functions, reducers and similar code, then recording again. Those changes
must be reviewed against the original code, so the final version is the fastest one and not a patch on top of
a patch. None of that code, old or new, is in the repo where this document was written.

This question is written for the agent. Read all of it before running anything.

### Rules

- You are reporting, not fixing. Change no source file, make no commit, and do not switch, rebase, merge or
  reset any branch. Every command below only reads.
- The owner gives you two names: the **work branch** (where the performance commits are) and the **base
  branch** (what the work branch was started from). If either is missing, STOP and ask. Do not pick a base
  branch yourself.
- Take old code from git only (`git show`, `git diff`). Never from memory, never from a summary of an
  earlier session.
- Quote code exactly, with file path and line numbers. Do not shorten, reformat or tidy it.
- "Reason not known" and "not measured" are correct answers. An invented reason or an estimated number is not.
- Report everything, including changes that were tried and later reverted.
- Names in this document belong to the other repo. Report the real names and rename nothing.
- If something here does not match what you find (no such branch, the commands return nothing, the client is
  not where you expect), STOP and report what you found.
- Write the answer into one file, `CLIENT_PERFORMANCE_REPORT.md`, at the repo root. Do not commit it. If the
  owner can move files out, also write the patch files named in step 4.

### Step 1: fix the range

Run these and put the output at the top of the report:

```
git status --short
git rev-parse --abbrev-ref HEAD
git rev-parse <work branch>
git merge-base <base branch> <work branch>
git log --oneline --no-merges <merge base>..<work branch> | wc -l
git log --oneline --no-merges <merge base>..<work branch> -- <client folder> | wc -l
```

The last two numbers are the commits on the work branch: all of them, and those that touch the client.

The merge base is called BASE below and the tip of the work branch is called TIP. If `git status` shows
uncommitted changes in the client, report them as a separate group: they are part of the current code but of no
commit.

If the base branch was merged into the work branch during the work, say so and list those merge commits
(`git log --oneline --merges BASE..TIP`). The three-dot diff in step 3 already leaves the base branch's own
changes out.

### Step 2: list the commits

```
git log --reverse --no-merges --date=short --format="%h %ad %an %s" BASE..TIP -- <client folder>
git log --reverse --no-merges --stat --format="--- %h %s" BASE..TIP -- <client folder>
```

For every commit, one row:

| Commit | Date | Message | Files | Performance change? (yes / no / partly) | If not, what is it? |
| --- | --- | --- | --- | --- | --- |

Do not decide from the commit message alone. Open each commit (`git show <commit>`) and read the diff. A
commit named "fix" or "cleanup" can hold a performance change, and a commit named "perf" can hold a behaviour
change.

### Step 3: list the changed code

```
git diff --stat BASE...TIP -- <client folder>
git diff --name-status -M BASE...TIP -- <client folder>
```

`-M` shows renamed and moved files. For a renamed file, the old code is under the old path.

For every changed file, list every function, reducer case, selector, effect, pipe, directive and component
that differs between BASE and TIP:

| # | File (old path if renamed) | Function, reducer, selector or effect | Commits that touched it, in order | Net change in one line |
| --- | --- | --- | --- | --- |

To find the commits of one function: `git log --reverse --format="%h %s" -L :<function name>:<file> BASE..TIP`.
If `-L` cannot find the name, use `git log --reverse -p BASE..TIP -- <file>` and read it.

Mark separately:

- code that is **new** on the work branch (no original exists),
- code that was **deleted** (quote the original),
- code that was changed and **changed back** (net difference is empty, but report the attempts).

### Step 4: for every row of step 3

1. **Original code**, from BASE: `git show BASE:<old path>`, the whole function.
2. **Current code**, from TIP: `git show TIP:<path>`, the whole function.
3. **Every step in between**, when more than one commit touched it: `git show <commit> -- <file>`, in order.
   For each step say what it tried and whether a later step undid it.
4. What was slow, and how it was noticed.
5. What calls this code and how often: on every store action, on every eagle update, on scroll, once per
   board, once per row drawn.
6. How much data one call handles: number of eagles, groups, boards, updates.
7. The recordings, before and after. For each: the tool (browser Performance panel, Angular DevTools profiler,
   a test, a console timer), the scenario step by step, the data size, the build (development or production),
   the machine, and the numbers. For a browser recording give the total scripting time, the number and length
   of long tasks, and the ten functions with the highest self time. If the recording files exist, give their
   paths. If no recording exists for a change, write "not measured".
8. Tests that cover the code, and whether they pass at BASE and at TIP.
9. Anything the user sees differently after the change: order, timing, what is shown while loading.
10. Your own doubt, if any: a change that looks slower, riskier or unneeded. Say why.

If files can be moved out, also write:

```
git diff BASE...TIP -- <client folder> > client-performance-net.patch
git log --reverse --no-merges -p BASE..TIP -- <client folder> > client-performance-by-commit.patch
```

The first file is the net change, the second is every step. They are untracked files; do not commit them.

### Step 5: the surroundings

Needed to judge any single change.

1. Versions: Angular, NgRx, RxJS, the virtual scroll library, the map library.
2. Change detection: `OnPush` everywhere or not (list components without it), signals or `async` pipe, zone
   or zoneless.
3. Store settings: runtime checks (immutability and serializability checks freeze and walk the whole state on
   every action), store devtools and whether they are on in the production build.
4. The shape of the store state for the board feature: every slice with its TypeScript type.
5. Every action: what dispatches it, and how often under a heavy update stream.
6. Every selector the board components use and which component uses it. Mark selectors that take a parameter
   (a board id, an eagle id) and say how each is memoised.
7. How a list of eagles is drawn: rows on screen, the `trackBy` or `track` key, what one row or card
   subscribes to.
8. Measured sizes in INT: eagles per board (typical, largest), groups per board, eagle updates per second
   (typical, peak), boards open per user.
9. Which user actions are still slow today, with times.

### Step 6: look for slow code that nobody changed yet

Go over the whole client folder, not only the changed files. This is a search, not a fix: report each finding
and change nothing.

Search commands are a start, not the whole job; read the reducers, selectors, effects and list components in
full. Suggested searches (`git grep -n -E "<pattern>" -- <client folder>`):

```
JSON\.parse\(JSON\.stringify|cloneDeep|structuredClone|isEqual\(
JSON\.stringify
\.reduce\(.*\[\.\.\.|\.reduce\(.*\{ *\.\.\.
\.(find|findIndex|indexOf|includes|filter)\(
\.sort\(|orderBy\(|sortBy\(
store\.select\(|select\(
createSelector|createFeatureSelector
combineLatest|withLatestFrom|mergeMap|shareReplay
\.subscribe\(
detectChanges\(|markForCheck\(|ChangeDetectionStrategy
\*ngFor|@for|trackBy|track 
addEventListener|fromEvent|HostListener|ResizeObserver|IntersectionObserver
setInterval|setTimeout|requestAnimationFrame
new Intl\.|toLocale|moment\(|new Date\(
new RegExp\(
```

What to look for:

**Reducers**

- One changed eagle copies a whole large object or array (a spread of thousands of keys per update).
- A loop that builds its result with a spread on each turn (`[...list, item]`, `{ ...map, [id]: item }`).
- `find`, `includes`, `indexOf` or `filter` on an array inside a loop over another array.
- Sorting, filtering or mapping a whole collection on every action.
- Deep copies or deep comparisons of state.
- A new object returned when nothing changed, so every selector and component after it runs again.
- Work that belongs in a selector (derived data kept in the state and rebuilt on every action).

**Actions and effects**

- One action dispatched per item in a loop, where one action with a list would do.
- One dispatch per server update under a heavy stream, with nothing that groups updates.
- An effect that runs for every action and filters late.
- `mergeMap` with no limit on requests; one request per id where one request with many ids exists.
- Fetching everything again when one item changed.
- A subscription to the server closed and opened again because unrelated state changed.

**Selectors**

- A selector created inside a component, a template or a function that runs often, so it is never memoised.
- A selector with a parameter that is shared between many rows (one-entry memory, so each row evicts the next).
- A selector that returns a new array or object every time (`map`, `filter`, spread) and feeds many components.
- A selector that reads the whole state or a whole large slice to answer about one item.
- Heavy work in a component (`map` in `ngOnChanges`, in a getter, in a subscription) that a selector should do
  once.
- A cache of selectors per id that is never emptied.

**Components and templates**

- A function call or a getter in a template that does real work.
- A component without `OnPush`.
- A list with no `track` key, or tracked by index, or with no virtual scroll.
- One store subscription per row or card, times thousands of rows.
- The same observable used with several `async` pipes with no sharing.
- An input that is a new object or array on every change detection.
- An impure pipe.
- Manual `detectChanges` or `markForCheck` in a loop or in a stream.
- Scroll, mouse move, resize or timer callbacks that run inside the Angular zone.
- A map that redraws every marker when one eagle changes.

**RxJS**

- `combineLatest` that fires once per source with nothing that merges the bursts.
- A stream with no `distinctUntilChanged` in front of heavy work.
- A cold observable subscribed several times, so the work or the request runs several times.
- `shareReplay` without `refCount`, or a `subscribe` with no matching unsubscribe.
- A `subscribe` inside a `subscribe`.

**Per-row cost**

- A date, number or text formatter built on each call (`new Intl.DateTimeFormat`, `toLocaleString`,
  a date library call) for every row.
- A regular expression built inside a loop.
- A `Map` or `Set` built again on every call from the same data.
- `JSON.stringify` used to compare objects or to build keys for large objects.

**Memory**

- A cache that only grows.
- Eagle content kept for every eagle ever seen.
- Listeners, timers or subscriptions that outlive their component.

For every finding, one entry:

| # | File and lines | The code, quoted | Why it costs | How often it runs, on how much data | Measured or suspected | In the changed code of step 3? |
| --- | --- | --- | --- | --- | --- | --- |

Order the findings by how often the code runs times how much data it handles, largest first. A slow function
that runs once per board matters less than a cheap one that runs for every row on every update.

### Step 7: which parts of the stand-in exist in the real client?

The other repo has a small stand-in client that solves the same problems. For each part: does the real client
have the same thing, under which name, and is it in the changed code?

| Stand-in part | What it does there | Real client: file and name | Changed on the work branch? |
| --- | --- | --- | --- |
| Boards reducer | One entry per open board; a board event replaces the whole result | | |
| Board selectors | One memoised selector per board id | | |
| Board rows | Turns groups and eagle ids into one flat list of rows | | |
| Card rows | Packs eagle rows into rows of 1 to 3 cards | | |
| Eagle content cache | Content in 4,096 buckets, so one update copies one bucket and not the whole cache | | |
| Eagle content state | Stores content; marks an eagle stale when a new version arrives | | |
| Viewports state | The eagle ids each open list has on screen | | |
| Missing eagles state | Eagles the service did not return | | |
| Version subscriptions | Decides what to watch, unwatch and fetch | | |
| Subscription set | Opens and closes subscriptions as the wanted list changes | | |
| Stream effects | Connects the streams to the store | | |

### Before you hand the report back

- Every commit of step 2 is in the table, and the number of rows equals the client count printed in
  step 1.
- Every file of `git diff --name-status` appears in step 3.
- Every row of step 3 has its original code and its current code.
- Every number has its tool and scenario, or says "not measured".
- Nothing in the repo changed: `git status --short` shows only the report and the patch files.
- A last section, "Could not do", lists every step you skipped or could not finish, with the reason.

**Answer:**

## 38. The Hasura migration files in this repository are not usable

Found on 2026-12-27. `scripts/hasura-migrations.mjs` reads `hasura/migrations/default/`, one folder per
migration with an `up.sql` and a `down.sql`. That folder does not exist. `hasura/migrations/` holds 14 flat
files with browser-download names (`down (1).sql`, `up (10).sql`, `up.sql`), and `up.sql` starts with
"Undo board indexes", so the names do not say which file is which. `npm run hasura:migrations` and
`npm run test:database` cannot run as they stand, and `hasura/README.md` describes the missing layout.

Nothing was changed. Needed from the owner: the real migration folders, or the order and direction of the
14 files, so the layout can be rebuilt.

Closed (owner decision, 2026-12-28): the Board migrations no longer go through Hasura. They are Knex
migrations applied by `packages/board-db` (see `board-db-service-design.md`). `hasura/`,
`scripts/hasura-migrations.mjs` and the Hasura case of `scripts/test/database.spec.mjs` are removed.

## 39. Inputs the service requires but never reads

Found on 2026-12-27.

1. Removed on 2026-12-28, see question 32. Was: `herdEnvironment` is required on every board, count and filter-options query. No SQL reads it. Its only
   effect is that it is part of the shared-query key, so two boards that differ only in environment run the
   same SQL as two separate shared queries. Does the real database separate data by environment? If yes,
   which column or schema does? If no, the field can stop being part of the key.
2. Renamed on 2026-12-28, see question 32. `characterType` (was `herdMode`) is required on `bankEagleIds` and
   then dropped. Same question.
3. `EagleBankInput` declares its id lists as `[String!]` while `SelectionInput` declares the same ids as
   `[ID!]`. Which does the real client send?

## 40. What the real models and utils libraries may hold

The models and utils packages (once one "contract" package) become the models library and the utils library of
the real repository. Two things in them depend on how those libraries are used there.

1. Do validation schemas (zod) belong in the real models library? Today the models package holds the schemas of
   the board query, the selection and the filters, and the types `BoardQuery`, `Selection` and `Filters`
   are derived from them. Only the service validates with them. If the models library holds plain types only,
   the schemas move to the service and those types are written by hand.
2. Does the real client build its cache keys with shared functions? The utils package holds `getBoardQueryKey`,
   `getBoardCountQueryKey` and `getBoardFilterOptionsQueryKey`, and only the stand-in client calls them. The
   service never compares its own key with the client's. If the real client has its own keys, these three
   leave the utils package, and query normalisation (used by them and by the service) moves to the service.

## 37. Open on 2026-12-27

A list, so nothing is lost. Details are under each number.

- 6: the kit is not yet checked against a real primary and standby.
- 14: why eagles are in the sync queue in INT, and what empties it.
- 18: which database user calls the queue drain and the cleanup.
- 20: the values of the `isPrevented` filter (now question 35, item 11).
- 21: how long the Hasura pod's startup check allows. (Which image runs the migrations was answered on
  2026-12-17.)
- 22: GIN index tuning.
- 24: the production kit was run locally only, not on INT.
- 25: whether the replicator ever truncates a source table.
- 26: the isolation level of the replicator's transactions.
- 27: overtaken on 2026-12-29: the queue drain and the cleanup belong to `board-db`, see question 27.
- 30: whether selection sharing is put back (owner decides 2026-12-27).
- 35: how the real client uses the Board API.
- 36: the real client's performance changes and their original code.
- 39: `characterType` is required but no SQL reads it (`herdEnvironment` was removed).
- 40: whether the real models library holds zod schemas, and whether the real client uses the shared query keys.

Questions 41 to 46 were asked after this list was written. They are not in it; see each one.

## 41. Does the replicator write with `session_replication_role = replica`?

**Where:** every Board trigger. All are set to `ENABLE ALWAYS` (`board.install_source_triggers`), and the
database service's verify fails when one is not.

In a session with `session_replication_role = replica`, PostgreSQL skips ordinary triggers. `ENABLE ALWAYS`
makes the Board triggers fire in that mode too. The replicator is application code that writes ordinary SQL
statements (question 17), so it most likely does not set this mode, and `ENABLE ALWAYS` is then a safety
margin. This is not confirmed.

**How to find out:** in the replicator's code or connection settings, look for `session_replication_role`;
or on the database, `SELECT rolname, rolconfig FROM pg_roles WHERE rolname = '<the replicator role>'` and
`SELECT datname, setconfig FROM pg_db_role_setting JOIN pg_database ON oid = setdatabase`.

**What the answer changes:** only the wording of the reason in `docs/02-flat-table-sync-and-triggers.md` section 5.3. The
writer's recommendation is to keep the triggers `ENABLE ALWAYS` either way; the owner has not ruled on it.

## 42. Can a wolf have no name?

Asked 2026-12-29. Who can answer: anyone who can run a read-only query on the source data.

**Where:** `eaglePlanningNames` (`eagle-planning-names.queries.ts`). It collects the names of the wolves, hawks
and campaigns linked to an eagle. For hawks and campaigns the query leaves out a missing name
(`FILTER (WHERE ... name IS NOT NULL)`). For wolves it does not.

**Why it matters:** the API declares `wolfNames: [String!]!`, a list with no missing entries. If one linked wolf
has no name, the list holds a missing entry and the whole `eaglePlanningNames` request fails with an error,
for that eagle, every time.

**The question:** can a row of `herd.wolf` have `name` empty (NULL)?

**How to find out,** on any reality's database:

```sql
SELECT count(*) AS wolves_without_a_name FROM herd.wolf WHERE name IS NULL;

SELECT is_nullable FROM information_schema.columns
 WHERE table_schema = 'herd' AND table_name = 'wolf' AND column_name = 'name';
```

**If the count is above 0, or the column allows NULL and the replicator can write one:** add the same filter
to the wolf names. One line of SQL.

**If the column is NOT NULL:** nothing to change; the case cannot happen.

Partly answered (owner, 2026-12-29): "The missing-name concern is resolved for this database. No null-name
filter or GraphQL contract change is needed on that basis. Other realities remain unverified." So no code
change was made. Still open: the same two queries on the other realities. Which reality "this database" is
was not said.

## 43. Should the "no" filter of `isAlternative` and `hasPartner` include eagles with no value?

Asked 2026-12-29. Who can answer: someone who knows the original board's behaviour, and anyone who can run a
read-only query on the source data.

**Where:** `buildFilterConditions` (`board-filters.sql.ts`). Both filters are a plain equality:
`eagle_row.is_alternative = <true or false>` and `eagle_row.moose_has_partner = <true or false>`.

**How it works today:** both columns may be empty (NULL). An eagle with an empty value is shown when the
filter is off, and hidden under both "yes" and "no".

- `is_alternative` is copied from the eagle's `isAlternative`. It is empty when the source value is empty.
- `moose_has_partner` is copied from the moose's `hasPartner`. It is empty when the source value is empty,
  and for every eagle whose moose row is missing.

The other true/false filters (`isGrazing`, `isTimeCritical`, `policy`, `onlyExistingSites`) read columns that
cannot be empty, so they do not have this case.

**The questions:**

1. Does the source ever hold an empty `isAlternative` on an eagle, or an empty `hasPartner` on a moose?
2. In the original board, does choosing "no" show the eagles with an empty value, or only those marked no?

**How to find out,** on any reality's database:

```sql
SELECT count(*) AS eagles_without_is_alternative FROM herd.eagle WHERE "isAlternative" IS NULL;

SELECT count(*) AS mooses_without_has_partner FROM herd.moose WHERE "hasPartner" IS NULL;

SELECT count(*) AS board_eagles_without_a_moose_row FROM board.eagle_row WHERE NOT moose_exists;
```

For question 2: in the original board, pick an eagle that one of the first two queries counts, choose "no" in
that filter, and see whether the eagle is listed.

**If all three counts are 0:** nothing to change; the case does not happen.

**If "no" should include the empty ones:** write the "no" side of the two filters as `IS NOT TRUE`. Two lines
of SQL.

**If "no" should show only eagles marked no:** nothing to change; that is what the service does today.

Partly answered (owner, 2026-12-29), from the recovered original normalization, the same for
`isAlternativeOptions` and `hasPartner`:

| Request value | Normalized filter |
|---|---|
| `[true]` | `true` |
| `[false]` | `false` |
| `[true, false]` | no filter |
| missing or `[]` | no filter |

What this settles: the filter is one true/false value after normalization, as in the service, and choosing
both "yes" and "no" shows every eagle, also those with an empty value.

Still open:

- Question 2 above: what `false` alone does with an empty value in the original's query. The normalization
  does not say.
- Where the normalization runs. The service accepts one true/false value under the names `isAlternative` and
  `hasPartner`. If the real client sends the list form (`isAlternativeOptions: [true]`) to the service, the
  service refuses it today.

## 44. In which form does the real client send the `isAlternative` and `hasPartner` filters?

Asked 2026-12-29. Who can answer: the team that owns the INT client, or anyone who can read the original
server's request type and the query it builds.

**Where:** the `BoardFiltersInput` type in `schema.graphql`, `boardFiltersSchema` in
`packages/models/src/board-filters/board-filters.schemas.ts`, and `normalizeBoardFilters` in
`packages/utils/src/board-filters/board-filters.utils.ts`.

**What the original does:** its recovered normalization turns a list into one value (table in question 43):
`[true]` becomes `true`, `[false]` becomes `false`, and `[true, false]`, `[]` or a missing value mean no
filter. The request field for the first filter is named `isAlternativeOptions`.

**What the service does today:** it accepts only the converted form, `isAlternative: Boolean` and
`hasPartner: Boolean`. `normalizeBoardFilters` runs on the server and copies both values as they are. Nothing
converts a list, and the name `isAlternativeOptions` does not exist in the service.

**Why it matters:** if the original converted on the server, the real client sends lists. The service then
refuses the request: `isAlternativeOptions` is an unknown input field, and `hasPartner: [true]` is a list
where one value is expected. Every board query with one of these filters would fail.

**The questions:**

1. Where does the original's list-to-value conversion run: in the client before the request is sent, or on
   the server after it arrives?
2. What exactly does the real client put in the request for these two filters? Please copy the two fields
   from a real request, with their names and values, once with "yes" chosen and once with both chosen.
3. Is the request field of the second filter named `hasPartner` (a list under the plain name) or
   `hasPartnerOptions`?
4. From question 43, still open: in the original's query, does `false` alone show eagles with an empty value?
   Please copy the condition the original builds for each of the two filters.

**How to find out:** for 1 to 3, the network tab of the original board with the filter set, or the client's
code that builds the board query variables. For 4, the original server's code that turns these two filters
into a query condition.

**If the client sends the single value:** nothing to change.

**If the client sends lists:** accept the list form under the original's names and convert it in
`boardFiltersSchema`, the way `latestEventAt` is already converted there. The SQL, `normalizeBoardFilters`
and the query keys stay as they are. Two fields in `schema.graphql`, two in the zod schema, their tests, and
the stand-in client's types.

Answered for 1 to 3 (owner, 2026-12-29): the original declares `isAlternativeOptions: [Boolean]` and
`hasPartner: [Boolean]`. The conversion runs on the server, in `AllocationBoardSearchParametersEntity`:
`[true]` becomes `true`, `[false]` becomes `false`, and `[true, false]`, `[]` or a missing value mean no
filter.

Done the same day: the service accepts both filters as lists under the original's names and converts them in
`boardFiltersSchema` (`singleBooleanOptionSchema`). The filter is named `isAlternativeOptions` in every place;
after the input schema it holds one true/false value or nothing. The SQL is unchanged.

Still open:

- Part 4, the same as question 43: what `false` alone does with an empty value in the original's query.
- The original's type `[Boolean]` allows an empty entry (`null`) in the list. The service refuses a list that
  holds one, as invalid input. Does the real client ever send one, and what does the original do with it?

## 45. Which Apollo Server version does the service load in the actual repo?

Asked 2026-12-29. Who can answer: anyone with a checkout of the actual repo and its installed packages.

**What was found here:** `packages/service/package.json` asks for `@apollo/server` version 5, but the service
runs version 4.13.0, which is end-of-life. The service code never loads Apollo Server itself.
`@nestjs/apollo` loads it, and it finds the copy at the top of `node_modules`. That copy is version 4 because
`@nestjs/apollo` depends on `@apollo/server-plugin-landing-page-graphql-playground` 4.0.1, which requires
Apollo Server 4. Every test in this repository ran on version 4.

**Why it is a question and not a fix:** which copy is loaded depends on the lock file, and the actual repo
has its own. The owner decided (2026-12-29) not to force the version here with an npm `overrides` entry.

**How to find out,** in the actual repo after installing:

```
npm ls @apollo/server
```

**If it shows one version 5 and nothing marked "invalid":** nothing to do.

**If it shows version 4 marked "invalid", as here:** the service runs an end-of-life Apollo Server there too.
The usual ways out are a newer `@nestjs/apollo` that no longer pulls in the playground package, or an
`overrides` entry in the root `package.json`; the team that owns the actual repo decides.

## 46. Board behaviours to confirm against the original

Asked 2026-12-29, after a full review of the service. Who can answer: someone who knows the original board's
behaviour, or who can read the original server's query code.

Each row is what the service does today, read from the code. None of it is known to be wrong. The question for
every row is the same: **does the original do this too?** A "no" is a visible difference on the board.

| # | What the service does today | Where |
|---|---|---|
| a | `isTimeCritical` is applied only when at least one of 17 other filters is set. Alone, it filters nothing. The 17 do not include `approvalA/B/C`, `method`, `coordinationStatus`, `huntStatus`, `polygons`, `onlyExistingSites`, `mooseCodes`, `hasPartner`, `wolfFilter`, `hawkFilter`, `boarFilter`, so with only those set it is also ignored. A list that holds both values is treated differently per filter: `isGrazingOptions: [true, false]` counts as set and switches `isTimeCritical` on, while `isAlternativeOptions: [true, false]` becomes no filter and does not. Does a both-values list count as set in the original? | `isTimeCriticalFilterActive`, `packages/utils/src/board-filters/board-filters.utils.ts` |
| b | The selection is (fox OR owl OR boar OR wolf OR hawk, presets included) AND `eagleIds` AND `elephantIds` AND `campaignId`. The last three narrow the board; they never add eagles. | `buildEagleSelectionConditions`, `eagle-selection.sql.ts` |
| c | A selection that holds only `campaignId` shows an empty board. | `hasSelectedIds`, `eagle-selection.utils.ts` |
| d | A preset that expands to nothing (deleted, or empty) empties the whole board, also when other ids are selected. | `eagle-selection.sql.ts` |
| e | Eagles without a moose are hidden on the board, in the count and in the search, but not in filter options and not in `bankEagleIds`. Filter options can offer a value that gives zero rows. | `board-query.sql.ts`, `filter-options.sql.ts`, `bank-eagle-ids.queries.ts` |
| f | "Has a moose" means the eagle has a moose id. An eagle that points at a moose row that does not exist is shown, unless `onlyExistingSites` is set. | `board-query.sql.ts` |
| g | Groups are ordered by byte order, ascending always: uppercase before lowercase, and `sort.direction` does not affect groups. The group of eagles with no value is placed where the word "null" would sort. Grove rank groups order as text: 1, 10, 2. | `board-query.sql.ts`, `board-grouping.sql.ts` |
| h | Grouping by wolf, hawk, hornet or elephant makes one group per combination: an eagle with wolves A and B is in the group "A, B", not in A and in B. Two wolves with the same name become one group. | `board-grouping.sql.ts` |
| i | Grouping by boar with both `boarIds` and a preset selected: eagles that came in through the preset's boars fall in the "no value" group, because the grouping looks at `boarIds` only. With the preset alone they get their boar's group. | `board-grouping.sql.ts`, `query-dependencies.utils.ts` |
| j | Text filters (`remark`, `clan`, `mooseCodes`, the search) are case-sensitive. | `board-filters.sql.ts` |
| k | Filters such as `fang`, `tangle`, `otterId`, `groveRankOptions` cannot ask for "no value". Only `approvalA/B/C`, `method`, `coordinationStatus` and `huntStatus` accept a null in the list for that. | `board-filters.sql.ts` |
| l | `isPrevented` compares the stored text with exactly `true` and `false`. Any other stored text matches no state. The "empty" state leaves out eagles whose moose row is missing. | `board-filters.sql.ts` |
| m | Filter options for wolves, hawks and boars list the selected ones (wolves: also the wolves of selected hawks), not the ones present on the board. A selection by fox only gets three empty lists. Options ignore the active filters. | `filter-options.sql.ts` |
| n | `bankEagleIds` and `eaglesByIds` return their rows in no defined order. `eaglesByIds` leaves out ids that do not exist, without saying so. | `bank-eagle-ids.queries.ts`, `eagle-entity.queries.ts` |
| o | The API declares `pelt`, `reducedEntity` and `wolfNames` entries as never empty. One source row with an empty value there fails the whole request. | `schema.graphql`, `eagle-entity.queries.ts` |
| p | Every board and count event carries the `boardId` the client sent. The service does nothing else with it. | `board.resolver.ts` |

Answered (owner, 2026-12-30), from the code of the original. Rows that match the service, nothing to change:
b, c, f, g, h, j for moose codes and the search, k, l, m, n, p for which eagles are chosen. Also: the 17
filters of row a are the same 17; missing sort values are last in both directions; the date range includes
both ends; an eagle matches when its moose is inside any polygon, and a polygon that crosses itself is not
repaired on either side; planning names of an unknown eagle are three empty lists.

Row d was written wrongly here. The code does what the original does: a preset that expands to nothing adds
nothing to the OR, and other selected foxes, owls, boars, wolves or hawks still match. Alone it gives an
empty board.

Row e, changed (owner, 2026-12-30: "use what the answer tells you"). The supplied code leaves out eagles
without a moose only when `onlyExistingSites` is set. The condition `moose_id IS NOT NULL` was removed from
the board, the count and the search (`board-query.sql.ts`), with the moose id as a dependency of every
query. A search text still leaves them out, because it is matched against the moose code. The method of the
original that would hide them always has an empty body in the supplied code, so this is not verified against
the deployed original.

Three indexes of `board.eagle_row` covered only rows with a moose (`eagle_row_otter`, `eagle_row_hornets`,
`eagle_row_geo`), so PostgreSQL could no longer use them for the `otterId`, `hornet` and `polygons` filters.
The condition was removed from them in commit `6826b0e`, in `1796256000013_board_finish_build`.

Differences found, and what was decided (owner, 2026-12-30):

1. `isGrazingOptions: [true, false]`. Changed. The original turns it into no filter, as it does for
   `isAlternativeOptions`. The service now does the same in the input schema, so the SQL, the
   `isTimeCritical` gate and the dependencies all see no filter.
2. `remark` and `clan`. Changed. The original schema declares both as lists (`[String]`, `root.gql` line
   129), and the supplied code matches them with `IN`. The service now takes a list for each and matches an
   eagle whose value equals one of the given texts. Before, each took one text and matched values that
   contain it. The body of the original's SQL handler is marked as a reconstruction, so the exact match is
   not verified against the deployed original. The list type is.
3. `%` and `_` in moose codes and in the search text. Kept on purpose. They are wildcards in the original.
   The service treats them as ordinary characters.
4. The row limit. Kept: groups first, then the sort inside each group, then the cut, with a limit of 10,000.
   These are confirmed product rules. The original cuts the sorted list before it groups, and its 5,000 is a
   local setting taken from a report.
5. `boardId`. Open, a question for the actual client. The original uses it as the id of the tree root and
   inside the ids of the groups. The service builds group ids from the group path only (`CLAN=ambush`,
   `board-tree.utils.ts`), so the same group has the same id on two boards. **The question:** does the
   client keep the groups of several boards in one store keyed by the group id alone? **If yes:** the
   groups of two boards overwrite each other, and the board id has to become part of the group ids.
   **If each board keeps its own groups:** nothing to change.
6. The keyboard function of the actual repo is `convertToHebrewKeyboard(value: string): string`. The
   placeholder here was renamed to that name and signature on 2026-12-30.
7. Repeated options in `groupBy`: the original removes them for the query but not for the tree, so it is not
   settled there either. The service accepts them.

Not confirmed by the supplied code: whether "off" includes empty values (the visible code uses equality, as
the service does), and whether `pelt`, `reducedEntity` or a wolf name can be empty in the source.

On/off evidence (owner, 2026-12-30), for the proposed rule of questions 43 and 44: the supplied code does not
agree with itself. Its normalizer turns `[false]` into the single value `false` for `hasPartner` and
`isAlternative`. Its two SQL handlers act only on a list, so read literally neither filter would be applied,
for "on" or for "off". The file marks those handler bodies as an inferred reconstruction. So it says nothing
about `= false` against `IS NOT TRUE` in the deployed original. The question stays open and the service keeps
plain equality.

**The questions that are not about the original:**

1. Does the real client send an explicit `null` for a selection or filter field it does not use (for example
   `owlIds: null`)? The API schema allows it, but the service refuses the request as invalid input. Only
   `filters`, `sort`, `eagleIds` and `text` may be null today. If the client sends nulls, the fix is to accept
   them in the two input schemas.
2. Is `NODE_ENV=production` set where the service runs? Without it the GraphQL playground page is served and
   the API describes itself to anyone who asks (introspection).

## Proposed rule for questions 43 and 44, part 4 (owner, 2026-12-29)

This is a proposed behaviour. It is not established behaviour of the original, and it is not in the code.
Question 43 part 2 and question 44 part 4 stay open.

The proposed rule: "off" is everything that is not "on", including eagles with an empty value. If the total is
800 and "on" shows 300, "off" shows 500. Ticking both shows all 800.

**What the service does (decided 2026-12-29: only what is verified):** on is `= true`, off is `= false`, both
or neither is no filter. An eagle with an empty value, or a missing moose row for `hasPartner`, is shown under
neither "on" nor "off". The `IS TRUE` / `IS NOT TRUE` form was tried the same day and taken out again.

**What is verified in the original:** only the input normalization. On becomes `true`, off becomes `false`,
both mean no filter.

**What is not verified in the original:**

1. Whether its SQL turns `false` into `IS NOT TRUE` or into `= false`. This decides whether an empty value
   counts as off.
2. For `hasPartner`, how the original reaches the moose. There are two shapes, and they differ for an eagle
   whose moose row is missing:
   - A condition on a left-joined moose with `IS NOT TRUE` includes that eagle under "off".
   - Selecting the matching ids from the existing moose rows leaves that eagle out, also when the inner
     condition is `IS NOT TRUE`. On plus off is then less than the total.

**How to find out:** copy the condition the original server builds for each of the two filters, with the join
or sub-select around it for `hasPartner`.

**If the original uses `= false`:** nothing to change; that is what the service does.

**If the original uses `IS NOT TRUE` on a left-joined moose:** write the "off" side of both filters as
`IS NOT TRUE`. Two lines of SQL.

**If the original uses `IS NOT TRUE` but selects from existing moose rows:** the same for `isAlternativeOptions`,
and for `hasPartner` "off" becomes `moose_exists AND moose_has_partner IS NOT TRUE`.

The other on/off filters already follow the rule, because their columns can never be empty: `isTimeCritical`,
`isGrazingOptions`, `policy`. `latestEventAt` with `['true']` or `['false']` also splits every eagle in two.

Not covered by this answer: `isPrevented` has three states (blocked, not blocked, empty), not two, and every
state requires the moose row to exist. See question 46, row l.

## 47. Does the real client close the old subscription, and wait after the last click?

Asked 2026-12-29. Who can answer: the team that owns the INT client, by reading the code that opens the board
subscription.

**Where:** `SharedQuery` in `packages/service/src/board/shared-queries/shared-query.ts`. The client side is in
the actual repo.

**What the service does:** a change of grouping, filter or sort is a different query. The service cancels the
running fetch of the old query only when its last subscriber leaves. It never cancels a fetch because its
result will be out of date, and it sends every result as soon as it is ready.

**Why it matters:** the client takes a while to build the board from one result.

- If the client leaves the old subscription open, the old query keeps running and keeps sending results. The
  client builds boards nobody looks at, and the old fetches hold connections of the pool of 8.
- If the client subscribes on every click, a user who clicks through five options gets up to five results
  when the query is fast, and builds up to five boards.

**The questions:**

1. When the user changes grouping, a filter or the sort, does the client close the previous board
   subscription before or when it opens the new one?
2. Does the client wait a short time after the last click before it subscribes (for example 200 to 300 ms)?
3. Does the client ignore a result that belongs to a subscription it has already closed?
4. Roughly how long does the client take to build the board from one result?

**If 1 is no:** the client must close it. Nothing in the service can replace that.

**If 2 is no:** add the wait in the client. A wait in the service would delay every first result, also for a
user who clicked once.

**If the answer to 4 is longer than about 250 ms:** while data keeps changing, the service can send a board up
to four times a second, faster than the client can build it. The fix on the service side is a minimum time
between fetches of one query. Proposed on 2026-12-29 and not built.

Added 2026-12-30, one more question for the same team:

5. How many times does the client try to reconnect after its socket closes, and does it ever stop? Since
   2026-12-29 the service closes every client socket with code 1013 ("try again later") when change polling
   has failed for 10 seconds. The graphql-ws client library reconnects on that code, but by default it gives
   up after 5 attempts in a row. A client on that default stays disconnected for good after an outage longer
   than a few attempts, until the user reloads the page. **If it stops:** set `retryAttempts` in the client
   so that it keeps trying.

Answered (owner, 2026-12-30), question 5: the client can stop. Its wrapper leaves `retryAttempts` at the
library default, which is 5 failed attempts in a row. `shouldRetry: () => true` does not lift that limit, and
a fatal close code stops it at once.

Read here from the library (`graphql-ws` 6.5.0, `client.js`):

- Code 1013 is not a fatal code, so the client reconnects after it.
- The count of failed attempts goes back to 0 each time a connection is acknowledged. The service
  acknowledges connections during a polling outage too. So closing the sockets every second during an
  outage does not use up the 5 attempts.
- The client stops when 5 attempts in a row do not reach any pod. The waits between them are 1, 2, 4, 8 and
  16 seconds plus up to 3 seconds each, so that is about 30 to 45 seconds with no pod reachable: every pod
  down, or the network between the client and the service broken. After that the board stays as it is until
  the user reloads the page.

Nothing to change in the service. The change is in the actual client: set `retryAttempts` so that it keeps
trying. Not done; it is the actual repo's code.

## 48. Grouped by wolf or hawk: which wolves name the group?

Asked 2026-12-30. Who can answer: someone who knows the original board, or who can read the original
server's grouping query.

**Where:** `buildGroupKeySql` in `packages/service/src/board/sql/board-grouping.sql.ts`.

**What the service does:** the name of a wolf group depends on how the eagles were selected.

- The selection holds no `wolfIds`: the group is named after all the wolves of the eagle. An eagle with
  wolves A and B is in the group "A, B".
- The selection holds `wolfIds`: the group is named after the selected wolves only. With wolf A selected,
  the same eagle is in the group "A". An eagle that came in through a fox and has none of the selected
  wolves is in the group of no value.

The same holds for hawks with `hawkIds`. Question 46 row i records the same behaviour for boars.

**Example:** eagle 102 has the wolves "Pack A" and "Pack B".

| Selection | Group of eagle 102 |
|---|---|
| by fox only | "Pack A, Pack B" |
| by wolf "Pack A" | "Pack A" |
| by fox, and by wolf "Pack C" | no value |

The first row was run on the test data. The other two are read from the code.

**The questions:**

1. In the original board, grouped by wolf: is an eagle with two wolves shown in one group named after both,
   or once under each wolf?
2. When the user selected specific wolves, does the original name the group after the selected wolves only,
   or after all the wolves of the eagle?
3. Where does the original put an eagle that has wolves, but none of the selected ones?
4. Are the answers the same for hawks?

**How to find out:** in the original board, select by one wolf, group by wolf, and look at an eagle that has
two wolves. Then select the same eagle by its fox and compare.

**If the original always names the group after all wolves:** drop the selected-wolves branch for wolf and
hawk. The group label then comes from the row itself, and the two label queries go away.

**If the original shows the eagle once under each wolf:** that is a different grouping (one eagle in several
groups) and needs its own design.

Answered (owner, 2026-12-30), from the original:

1. An eagle with two wolves appears once, in a combined group such as "Wolf A, Wolf B".
2. With specific wolves selected, the group label holds only the selected wolves linked to that eagle. An
   eagle with A and B, with only A selected, is labelled "Wolf A".
3. An eagle with none of its wolves selected: if the wolf selection is the only selection that could admit
   it, it is not on the board. If another selection admits it, it is in the group of no value.
4. Hawks follow the same three rules.

This is what the service does. Nothing to change.

Answered (owner, 2026-12-30), question 46 row i, boars with a preset: in the original the group labels use
the directly selected boar ids only. Boar ids that a preset expands to are not added. An eagle admitted only
through a preset's boar gets the group of no value when direct boars are also selected. This is what the
service does. Nothing to change.

## 49. Is an empty text the same as no value, in groups and in filter options?

Asked 2026-12-30. Who can answer: anyone who can run a read-only query on the source data, and someone who
knows the original board.

**Where:** `buildGroupKeySql` in `board-grouping.sql.ts` and `filter-options.sql.ts` in
`packages/service/src/board/sql/`.

**What the service does:** a text column can hold a value, an empty text (`''`) or nothing (NULL). The service
treats the empty text in three different ways:

| Place | Empty text is |
|---|---|
| Groups by wolf, hawk, hornet, elephant and boar | the same as no value: one group |
| Groups by tangle, tangle reason, clan, fang, tether status, fox name and the other plain text columns | its own group, next to the group of no value: two blank-looking groups |
| Filter options for tangle and tangle reason | left out of the list |
| Filter options for fang | listed, as a blank entry |

The test data has this case: eagle 101 has an empty tangle reason, so grouping by tangle reason gives a group
with the key `''`.

**The questions:**

1. Does the source hold empty texts in these columns? The counts below answer it.
2. In the original board, is an eagle with an empty text shown in the group of no value, or in a group of its
   own?
3. Does the original list an empty entry in the filter options?

**How to find out,** on any reality's database:

```sql
SELECT count(*) FILTER (WHERE tangle = '')           AS empty_tangle,
       count(*) FILTER (WHERE "tangleReason" = '')   AS empty_tangle_reason,
       count(*) FILTER (WHERE clan = '')             AS empty_clan,
       count(*) FILTER (WHERE fang = '')             AS empty_fang
  FROM herd.eagle;
```

**If all counts are 0:** nothing to change; the case does not happen.

**If empty texts exist and the original shows them as no value:** wrap the plain text group column in
`NULLIF(column, '')`, one line, and leave the empty fang out of the filter options, one condition.

Answered (owner, 2026-12-30), from the original's code:

- Groups: an empty text and no value have separate group keys. The label shown can use a fallback text, so
  the two groups may look alike.
- Filter options: tangle and tangle reason leave out empty texts. Fang leaves out only missing values, so an
  empty text can be listed. There is no list of clan options.

This is what the service does on all points. Nothing to change. Question 1, the counts, no longer decides
anything.

## 50. Where do eagles with no value go when the board is sorted?

Asked 2026-12-30. Who can answer: someone who knows the original board.

**Where:** `buildEagleSortSql` in `packages/service/src/board/sql/board-grouping.sql.ts`.

**What the service does:**

- Eagles with no value in the sort column are last, both ascending and descending. Sorted by latest event,
  an eagle with no event is at the bottom in both directions.
- Eagles with the same value are ordered by eagle id, ascending always, also when the sort is descending.
- Question 46 row g covers the order of groups. This question is about the order of eagles.

**The questions:**

1. In the original, sorted descending, are eagles with no value at the top or at the bottom?
2. In the original, how are eagles with the same sort value ordered among themselves?

**If the original puts them first on descending:** remove `NULLS LAST` for the descending direction. One
line.

## 51. What exactly do the list filters, the date range and the polygons match?

Asked 2026-12-30. Who can answer: the team that owns the INT client for the polygon format, and someone who
can read the original server's filter query for the rest.

**Where:** `buildFilterConditions` and `polygonCoordinatesToWkt` in
`packages/service/src/board/sql/board-filters.sql.ts`.

**What the service does:**

- `hornet`, `wolfFilter` and `hawkFilter`: an eagle matches when it has at least one of the given values.
  It does not need to have all of them.
- `latestEventAt` as a from-to range: both ends are included. An event exactly on the boundary belongs to
  two ranges that touch.
- `polygons`:
  - Several polygons: an eagle matches when its moose is inside any of them.
  - Each corner is written as `x y`, and the database reads that as longitude then latitude. So `x` must be
    the longitude.
  - The service closes the polygon itself, by repeating the first corner at the end. A client that already
    sends a closed polygon gets that corner twice.
  - The corners are reordered by `serialNumber` only when the first corner has one. A corner without a
    number counts as 0.
  - An eagle whose moose has no location never matches.

**The questions:**

1. For `hornet`, `wolfFilter` and `hawkFilter` with several values: does the original show eagles that have
   any of them, or only eagles that have all of them?
2. Does the original include both ends of the date range?
3. Which of `x` and `y` does the real client send as the longitude?
4. Does the real client send the polygon already closed (first corner repeated at the end)?
5. Does the real client send `serialNumber` on every corner, on none, or on some? Are the corners already in
   drawing order?
6. Can a user draw a polygon that crosses itself, and what does the original do with it?

Answered (owner, 2026-12-30), question 1: in the original `hornet`, `wolfFilter` and `hawkFilter` match an
eagle that has any value of the list, and separate filters are combined with AND. This is what the service
does.

Answered (owner, 2026-12-30), questions 3 to 5: `x` is the longitude and `y` the latitude. The corners are
ordered by ascending `serialNumber` when it is given, and kept in the order of the list otherwise. The ring
is closed by the server. The corners are never sorted by their coordinates. This is what the service does.
Nothing to change. Questions 2 and 6 are open.

**Why it matters:** swapped axes or a different corner order give a wrong or empty board with no error.

**If the client always sends `serialNumber`:** sort by it always. **If the corners are always in order:**
remove the field and the sort, about 4 lines and one schema field.

## 52. Watching entities and planning names: what do "no version" and "unknown eagle" mean?

Asked 2026-12-30. Who can answer: the team that owns the INT client.

**Where:** `updateSubscribedEntities` in
`packages/service/src/eagles/entities/entity-version-subscriptions.ts`, `fetchEagleVersions` in
`eagle-entity.queries.ts`, and `eagle-planning-names.queries.ts` in `packages/service/src/eagles/lookup/`.

**What the service does:**

- When the client starts to watch an entity it may give the version it already has. The service sends a
  version only when it differs from the given one.
  - Version left out: the service sends the current version, or `null` when the entity does not exist.
  - Version given as `null`: the service takes it as "the client knows the entity does not exist". For an
    entity that does not exist it then sends nothing.
- The version is a hash of the whole entity as the service builds it. It is not a number from the database.
  Two releases of the service that build the entity differently give different versions for the same data.
- `eaglePlanningNames` for an eagle id that does not exist returns three empty lists, the same answer as for
  an eagle with no wolf, hawk or campaign.

**The questions:**

1. When the client has no version yet, does it leave `version` out or send `null`?
2. After the client hears that a version changed and fetches the entity, does it send the watch request again
   with the new version? If it does, and two releases run side by side during a rollout, the client can loop:
   watch, changed, fetch, watch. Question 29 asks whether the fetch can reach another pod than the socket.
3. Does the client need to tell "this eagle does not exist" from "this eagle has no planning names"?

**If the client sends `null` for "no version":** treat `null` like a missing version. One line.

**If 3 is yes:** return an error, or nothing, for an unknown eagle. A few lines in the query.

## 53. Can the lookups "which wolves and elephants is this eagle in" get slow in production?

Asked 2026-12-30. Who can answer: the owner, with whoever administers the database.

**This is not a defect that was found. It is a state that a test produced, and that production may or may not
reach.** The initial build measured on INT took 88 seconds for 213,609 eagles, and the SQL has not changed
since.

**Where:** `board.write_eagle_rows` in the migration `board_row_sync`: the joins
`wolf."preyIds" @> ARRAY[featherCode]` and `elephant."eagleIds" @> ARRAY[id]`, each served by a GIN index.

**The mechanism.** A GIN index does not add newly written rows at once. It keeps them aside (`fastupdate`, on
by default) and adds them at the next vacuum or autoanalyze, or when they pass 4 MB. Until then every search
reads all the rows kept aside. The sync makes these two searches once for every eagle, so the cost is paid
once for every eagle of a statement.

**What happened in the test.** The performance suite created the tables with their indexes, loaded all the
data in bulk, ran `ANALYZE` without `VACUUM`, and started the build seconds later. Every wolf and elephant
was still kept aside, and the build locks the tables, so no background cleanup could run.

| Initial build | Time |
|---|---|
| INT, 213,609 eagles (measured by the owner in December) | 88 s |
| Generated data, 200,000 eagles, vacuum after the load, through the board-db service | 88 s |
| Generated data, 200,000 eagles, no vacuum after the load, migrations applied by hand | 2,434 s |
| Generated data, 20,000 eagles, vacuum after the load, through the board-db service | 38 s |
| Generated data, 20,000 eagles, no vacuum after the load, through the board-db service | 70 s |

Left idle afterwards, the database had added the rows by itself: autovacuum does it. The generator now ends
with `VACUUM ANALYZE`.

**Where the state could still occur in production:** when a sync runs after many wolves or elephants were
written and before autovacuum reached the table. Measured with autovacuum turned off for the two tables, on
200,000 eagles and 4,000 wolves, with a tenth of the wolves and elephants written: a statement of 200 eagles
took 3.5 s against 0.2 s, and renaming one wolf 1.2 s against 0.06 s. Autoanalyze starts at about a tenth of
a table's rows, so this is near the most that is kept aside between two cleanups. With few writes to wolves
and elephants the state is never reached.

**The questions:**

1. How often are wolves and elephants written, and how many at once?
2. How many wolves and elephants are there, and how many eagles does one list? The generated data assumed 50
   and 5.
3. Has a statement of the replicator ever been slow right after it wrote wolves or elephants?
4. With the `pgstattuple` extension: what does `SELECT pending_pages FROM pgstatginindex('<index>')` show
   for the two indexes at a normal moment and right after the periodic replacement?

**If the state is reached:** `ALTER INDEX <index> SET (fastupdate = off)` on the two indexes makes it
impossible; a write of one wolf then costs about 2 ms against 0.2. It was written into the index migration,
tested, and removed again on 2026-12-30 by the owner's decision: nothing shows that production needs it. Only
the owner of an index may set it. A table of the Board's own with one row for each wolf and eagle pair would
replace the list search; the owner decided on 2026-12-30 not to build it for now.

**Also measured, and needing nothing:** the other GIN indexes (eagles by hornet, by elephant, by badger;
wolves by hawk; flat rows by wolf, hawk and elephant) are searched once for a query. After 20,000 changed
eagles their searches took 0.3 to 16 ms against 0.04 to 5 ms. With 400 wolves the planner reads the whole
wolf table for each eagle and a chunk of 500 takes 0.8 s against 0.03 s with the index; with 4,000 wolves it
uses the index. A rewrite of the lookup to one search for a whole chunk gave equal results and no gain.

## 54. How is the board built again after the source tables are replaced?

Asked 2026-12-30. Corrected the same day: the first text said that nothing fills the flat table a second
time. That was wrong, `board.rebuild()` exists. Who can answer: the owner, with the team that runs the
replicator.

**Where:** the migrations `board_source_indexes`, `board_source_triggers` and `board_maintenance`
in `packages/board-db/sql/migrations`, and `docs/decisions/001-...`.

**The fact, from the owner (2026-12-30):** on a rollback and on a change of the source tables, the source
tables are replicated on the side under a different name. When that is finished, they replace the live
tables. The flat table must be made again after that.

**Why it matters:** the tables that come in carry none of the Board's triggers and none of the indexes the
Board created. From that moment no change to them reaches the flat table, and nothing reports it. The boards
stay wrong without an error.

**What exists since 2026-12-31 (built and tested, `docs/03-board-db-migrations-and-jobs.md` 4.6):**

- **A release restores the Board (owner, 2026-12-31: "more by migrations, less in general comparisons").**
  After every replacement a release raises `timesApplied` of the migrations `board_source_indexes` and
  `board_source_triggers` in `sql/migrations.json`. Its start reverts the two and applies them again,
  which creates the source indexes and triggers on the new tables; it then analyzes the new tables, cleans
  their GIN indexes and computes every flat row again, all in one transaction with source writes waiting.
  A restart alone repairs nothing. This replaced, on the same day, a first version in which every start
  compared the triggers with the list and repaired what was missing.
- **The running service reports missing triggers every minute** (a metric and an error in the log) and
  repairs nothing.
- Reverting every migration passes when the triggers are gone.
- `CALL board.rebuild()` is still there for a repair by hand.

Measured at 200,000 generated eagles on a developer machine: the restore took 40 to 54 seconds. The text
below this point is the history of how the way was chosen.

**What existed before:**

- `CALL board.rebuild()`. Nothing called it.
- Nothing put the triggers or the source indexes back.
- Nothing noticed that triggers were missing.

**Tested on the test database (2026-12-30):**

1. One source table was replaced by a new empty table of the same name. The Board's triggers went from 57
   to 54. The flat row of an eagle that had a row in that table stayed as it was.
2. `CALL board.rebuild()` then succeeded with the three triggers missing, and corrected the row.
3. Reverting `board_source_triggers` failed:
   `trigger "board_after_insert" for table "eaglePolicy" does not exist`. Its `down.sql` drops every
   trigger by name. Through `sql/migrations.json` this failure ends the service start, for every reality.
4. Applying the migrations again changed nothing: `board_source_triggers` is recorded as applied, so the
   count stayed 54.

So reverting `board_source_triggers`, applying it again and then rebuilding, which the guide of the removed
board kit gave, does not work today.

**How the replacement is done (owner pasted the code, 2026-12-31).** It is five PostgreSQL functions in the
schema `replications`, called by a person.

- `clone_and_backup_tables_with_sync_and_monitor_from_schemas` takes a list of tables and three schema
  names: the side schema, the live schema and a backup schema. `clone_and_backup_tables_and_views` does the
  same and also saves the creation scripts of the listed views, drops the views before, and creates them
  again after.
- For each name, `clone_and_backup_table_with_sync_and_monitor_from_schema` replaces three tables: the
  table, `<table>_sync` and `<table>_monitor`.
- For each of those, `clone_and_backup_table_from_schema` copies the live table into the backup schema,
  **drops the live table**, and clones the side table into its place.
- The clone (`clone_table_between_schemas`) is
  `CREATE TABLE ... (LIKE ... INCLUDING CONSTRAINTS INCLUDING INDEXES INCLUDING DEFAULTS)` and then
  `INSERT INTO ... SELECT *`.

What follows from the code:

- **It is a drop and a clone, not a rename.** Every trigger on a replaced table is gone. The 2026-12-30
  test (point 1 above) showed the same on a table replaced by hand.
- **The new table has the indexes of the side table,** under new generated names and without comments. An
  index the Board created on the old live table is there only if the side table has an equal one. The
  Board finds its own source indexes by name and comment, so it will not see an equal one as its own.
- **Grants are not copied.** The new table has its owner's rights only. The API service reads the eagle
  table for entity data. Not checked: which user reads it, and whether default rights cover it.
- **One call is one transaction,** because a function cannot commit. All the tables of the call are
  replaced together, and each dropped table stays locked until the end. This answers question 1 for the
  tables of one call. Not known: whether one reality is one call.
- **A table that is missing on the side is skipped with an error line,** and the others are still replaced.
- **The functions already put back one kind of dependent object, the views.** Nothing does that for the
  Board's triggers.

**The way this makes possible (recommended by the assistant, 2026-12-31, not decided).** One Board function
creates the missing source indexes and triggers from the two lists the Board already has
(`board.required_source_indexes()`, `board.expected_source_triggers()`). The person who runs the
replacement calls it as the last step of the same transaction, so no source write can happen while the
triggers are missing. `CALL board.rebuild()` runs right after, as a call of its own, because it commits
in chunks. Until it ends, the flat rows that differ are old. This needs one more call in the replacement's
script, which belongs to the replicator's team.

**What must happen after a replacement, in this order:** the source indexes are created again, the triggers
are created again, and only then the flat table is made again. If the flat table is made first, a change
that arrives before the triggers exist is missed.

**The ways that were raised. None is decided.**

- **A job of the database service.** It counts the Board's triggers. When some are missing it creates the
  missing indexes and triggers and calls `board.rebuild()`. Needs a kit function that creates only what is
  missing. Source writes do not wait for the rebuild. The boards are stale from the replacement until the
  rebuild ends.
- **The replicator calls the same two steps** right after it replaces the tables. The shortest stale time,
  but the replicator's team must add and keep the call.
- **An operator runs the two steps by hand** after each replacement.
- **New migrations for each replacement (raised by the owner).** One deploy, made after the tables were
  replaced, marks the old migrations `down` and adds new ones marked `up`. The service reverts and installs
  in one transaction, so the result is exact, as in a first install. Its costs: source writes wait for the
  whole install, as in a first install (88 seconds measured on INT at 213,609 eagles, 40 minutes on generated
  data of 200,000 eagles, question 53; not measured in production). Reads of the flat table wait as long,
  because the table is dropped and created in that transaction. Every reality is built again together,
  because `sql/migrations.json` is one file for all of them. Each replacement needs a code change and a
  release. Between the replacement and the deploy the boards are stale. The build writes nothing to the
  change log, so the API service must be restarted or the new migrations must write the line that tells it
  to fetch everything again. It also needs the revert of `board_source_triggers` to pass when triggers are
  missing (point 3 above).

**The questions:**

1. Are all the source tables of a reality replaced in one transaction, or one after the other over time?
2. How often does a replacement happen, and is it always planned by a person?
3. Are the realities replaced together or each on its own?
4. After a replacement, how long may the boards be stale?
5. How long may the replicator's writes wait?
6. **Which database user does the database service connect as, and may it create triggers and indexes,
   run `ANALYZE` and clean a GIN index on the tables that come in?** The replacement does not copy grants,
   and the new tables belong to whoever ran it. If it may not, the restore fails and the service does not
   start. This is the risk that is least known.
7. Can the deployment of the release that raises `timesApplied` be the last step of the replacement's procedure, inside the
   minutes in which the clients are already down?
8. How many pods of the database service run? With more than one, a second pod can fail its start while
   the first restores, and start cleanly at its next try.
9. In INT, right after a real replacement and before anything else runs: what do
   `SELECT pending_tuples FROM pgstatginindex('<index>')` on the GIN indexes of the wolf, elephant and eagle
   tables and `SELECT reltuples FROM pg_class` on the new tables show? On generated data the pending lists
   held 188,428 entries and no table had statistics; the restore corrects both itself, and this would
   confirm that the real replacement leaves the same state.

## 55. Is there a connection pooler between the API service and the database?

**Why it matters:** the service sets three session settings on every connection it opens: `jit=off`,
`work_mem=16MB` and `client_connection_check_interval=1s`. It sends them as the `options` start-up parameter
of the connection (`packages/service/src/database/database-pool.factory.ts`). A pooler such as PgBouncer
rejects a start-up parameter it does not know, unless it is told to ignore it (`ignore_startup_parameters`).
A proxy that passes the connection through untouched, such as HAProxy in TCP mode, is not affected.

The third setting is what stops a cancelled query on the database server: the service ends the connection,
and the server notices within a second. A pooler in transaction mode would also break that, because ending
the client connection does not end the server connection behind it.

**Questions:**

1. What is on the route from the service to the database in INT and in production: a direct connection, a TCP
   proxy, or a pooler? If a pooler: which one, and in which mode (session or transaction)?
2. If there is a pooler, does it pass the `options` start-up parameter?

**If the answer is a direct connection or a TCP proxy:** nothing to change.

**If the answer is a pooler:** the three settings must be set another way (on the database role, or with
`SET` after connecting), and cancelling a running query needs another design. Both are changes to the pool
factory and to `withReadOnlyTransaction`.
