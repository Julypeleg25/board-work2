# Board system — documentation exam: answer key

Derived from the source code only (no documentation was read). Line numbers are those of the working tree on branch `migration-review-updates` at the time of writing.

**Grading.** Each bullet is MUST (an answer that misses it, or contradicts it, is wrong or dangerously incomplete) or NICE (extra depth). "A wrong answer would say" is the most plausible mistaken belief.

**Path shorthand** (all under `packages/`):

| Short | Full path |
|---|---|
| `0001` … `0007` | `eagles-db/sql/migrations/0001-board-tables.sql`, `0002-board-row-sync.sql`, `0003-board-source-triggers.sql`, `0004-board-maintenance.sql`, `0005-board-initial-build.sql`, `0006-board-row-indexes.sql`, `0007-board-source-index.sql` |
| `db/…` | `eagles-db/src/…` |
| `svc/…` | `service/src/…` |

---

## Q1 (CHANGE) — poll interval and retry delay

*I want boards to update faster, so I plan to cut the pause between the read service's checks for database changes from a quarter of a second to 50 ms, and also shorten the delay it waits after a failure. What does each number control, what else is affected, and will I see the improvement in the metrics?*

- MUST — The interval (`POLL_INTERVAL_MS = 250`) is the pause after a poll *finishes successfully* before the next one starts; polls run one at a time and never overlap. `svc/database/change-log/database-change-monitor.constants.ts:1`, `svc/database/change-log/database-change-monitor.ts:44-68`.
- MUST — The failure delay (`FAILED_FETCH_RETRY_DELAY_MS = 1000`) is one constant shared by three things: the poll after a failed poll, the refetch of a live query after a failed fetch, and the retry of an entity-version fetch. Changing it changes all three, and a small value hammers the database during an outage. `svc/common/fetch-retry.constants.ts:1`, `database-change-monitor.ts:62`, `svc/board/shared-queries/shared-query.ts:92-97`, `svc/eagles/entities/entity-version-fetcher.ts:51-56`.
- MUST — Lowering the interval only changes how soon a change that is *already in the flat table and the change log (on the database the service reads)* is noticed. It does nothing for changes that went to the sync queue (drained by another process once a second) — those are late by the drain, not by the poll. `0003:20-23`, `db/maintenance/maintenance.constants.ts:3-8`.
- MUST — Cost of a lower interval: proportionally more read-only transactions on the database, on a dedicated pool of one connection with a 5 s statement timeout; correctness is not affected. `svc/app/database.module.ts:23-33`, `svc/database/database-pool.constants.ts:12-14`.
- NICE — The "refresh duration" metric is measured from the moment the query was invalidated (that is, after the poll), so it will not show the gain; the poll itself is visible in `eagles_bff_database_change_poll_duration_seconds` and `eagles_bff_database_change_polls_total{status}`. `shared-query.ts:64-67,172-175`, `svc/common/metrics/metrics.ts:10-22,41-47`.
- NICE — The first log line of the poller reports the interval (`Database change polling started`, `pollIntervalMs`). `database-change-monitor.ts:84-89`.

A wrong answer would say: "the retry delay belongs to the poller only", or "with 50 ms every change shows up within 50 ms".

---

## Q2 (CHANGE) — the inline sync limit

*A statement that affects many eagles is not synced straight away. I want to raise that threshold to 2,000. Where is it set, in whose session does it take effect, what does it count, and what do I trade?*

- MUST — The threshold comes from the SQL function `board.inline_limit()`: the custom setting `board.inline_limit`, default 200, never below 0. It is not a constant or environment variable of either Node service. `0003:4-7`.
- MUST — It is read inside the trigger, so in the database session of *whoever writes the source table*. To change it: set `board.inline_limit` for that role or database, or ship a new migration that replaces the function's default. Setting it on the maintenance service's connection has no effect on triggers. `0003:14-23` (called from every `on_*_change`, e.g. `0003:121`).
- MUST — It counts *affected eagles*, not rows of the statement: one changed moose/fox/wolf row that many eagles reference can exceed it. `0003:19-20`, `0003:155-156`, `0003:232`.
- MUST — Raising it puts more work inside the writer's transaction: the statement on the source table gets slower, and the per-eagle advisory locks it takes are held until that transaction ends, making other writers and the queue worker wait for those eagles. `0002:86-92`.
- MUST — Lowering it (0 = always) sends more to the queue: the source write is cheap, but the board lags until the queue worker gets to it (runs every second, 500 queue rows per call). `0003:20-22`, `db/maintenance/maintenance.constants.ts:3-8`.
- NICE — Over the limit the whole id list is queued with reason `large_statement`, in the writer's own transaction (commits or rolls back with the write). `0003:9-12,21`.
- NICE — How to notice: queue size and age metrics / `SELECT queue_reason, count(*) FROM board.eagle_sync_queue GROUP BY 1`; latency of writes to the source tables.

A wrong answer would say: "it is a setting of the maintenance service", or "it counts the rows the statement touched".

---

## Q3 (CHANGE) — change-log retention

*The change log is kept for a day. Can I cut it to ten minutes? Where is it defined, what depends on it, and what goes wrong if it is too short?*

- MUST — The retention is the default of the second argument of `board.delete_expired_change_log_rows(batch_size, retention_period DEFAULT '1 day')`. The cleanup job passes only the batch size (10,000) and runs hourly, so changing it means a new migration (new default) or changing the job's statement; and with an hourly run rows live up to "retention + 1 hour" anyway. `0004:89-101`, `db/maintenance/maintenance.constants.ts:10-15`.
- MUST — The read service learns about changes *only* by reading change-log rows it has not delivered yet. A row deleted before an instance has read it is a lost invalidation: the affected boards and entity versions stay stale until something else changes them, and nothing reports it. `svc/database/change-log/change-log.queries.ts:8-13`, `svc/database/change-log/fetch-change-log.ts:9-21`.
- MUST — So the retention must be longer than the longest time a row can wait to be read: replica lag plus the longest polling outage (the service keeps its cursor across failed polls and expects the rows to still be there when it recovers). `svc/database/change-log/database-change-monitor.ts:52-62,91`.
- MUST — Age is measured from `changed_at`, which defaults to `now()` = the *start of the writing transaction*. Rows written by a long transaction are already old when they commit; with a ten-minute retention a transaction that ran longer could have its rows deleted before anyone reads them. `0001:62`, `0004:93`.
- NICE — Nothing else needs the history: the flat table is the data, the log is only a notification stream. A service that starts begins at the current oldest open transaction and replays nothing. `fetch-change-log.ts:12`.
- NICE — Deletion is in batches, oldest first, skipping locked rows, and the job repeats at once while a batch comes back full. `0004:92-99`, `0001:68`, `db/maintenance/job-loop.ts:13-19`.

A wrong answer would say: "the log is needed to rebuild the board / to replay to new subscribers, so it must be long", or "it is a constant in the Node job".

---

## Q4 (CHANGE) — a trigger on a new source table

*A new source table must start influencing the board. What do I have to add or change, and what happens if I only add the trigger?*

- MUST — A *new* migration file (files are applied in file-name order, once; an applied file is never run again and there is no undo). In it, call `board.install_source_triggers(schema, table, function)`, which creates the three triggers (insert / update / delete), per statement with `old_rows` / `new_rows`, and sets them `ENABLE ALWAYS`. `db/migrate/sql-files.utils.ts:10-13`, `db/migrate/sql-migration-source.ts:12-14`, `0003:497-517`.
- MUST — Raise the expected trigger count (57 today = 19 installs × 3) by 3 in the same release. Otherwise the check "board triggers installed and always enabled" fails: at start the maintenance process throws and exits *after* migrating (so no queue drain, no cleanup), and `/health` is 503. `db/verify/verify.constants.ts:2`, `db/verify/verify.ts:37-42`, `db/maintain-realities.ts:26-33`.
- MUST — The trigger function must follow the existing shape: find the affected eagle ids, then hand them to `board.sync_or_queue_eagles` (which applies the size limit and catches sync errors) and/or `board.log_entity_data_changes`; react only when a relevant column really changed (compare `old_rows` with `new_rows`). `0003:14-43`, pattern `0003:138-167`.
- MUST — It must be `SECURITY DEFINER` with `search_path = pg_catalog, pg_temp`, so every object is schema-qualified (e.g. `public.ST_AsEWKB`), and execute must be revoked from PUBLIC — the revoke block of 0003 ran once and does not cover a function created later. `0003:139,153`, `0003:541-551`.
- MUST — If the table feeds a value shown on the board, the trigger alone changes nothing: the sync query must read the table, and a new flat column needs the table, `board.changed_fields`, and the service's column list and field maps (see Q5). Existing rows are then brought up to date with `CALL board.rebuild()`; triggers only see future changes. `0002:95-202`, `0002:18-71`, `0002:284-328`.
- NICE — The trigger name prefix must start with `board` to appear in `board.trigger_status` / `board.health`; a second trigger set on a table that already has one needs its own prefix. `0004:103-110`, `0003:535-539`.
- NICE — The initial build locks "every table that has a board trigger", found from the catalog, so it covers the new table automatically; the invalid-index check covers only schemas `board`, `herd`, `zoo`. `0005:15-23`, `verify.constants.ts:24-28`.

A wrong answer would say: "add a `CREATE TRIGGER … FOR EACH ROW` to the existing triggers migration and that is all".

---

## Q5 (CHANGE) — renaming or dropping a flat-row column

*I want to rename one column of `board.eagle_row` (or drop one). List everything that has to change. If I miss a place, does something fail loudly?*

- MUST — Database side, in one new migration: the table; the insert list, select list and `ON CONFLICT … SET` list of `board.sync_eagle_rows`; and `board.changed_fields`, which compares every column by name and returns the column *name as text*. Plus any index on it. `0001:6-49`, `0002:204-242`, `0002:18-71`, `0006:7-16`.
- MUST — Missing a SQL place does *not* fail at migration time (function bodies are text; the sync body is dynamic SQL). It fails at run time on every sync — and inside a trigger that error is caught: writes to the source tables keep succeeding, the eagles pile up in the queue as `sync_failed`, the queue worker fails on them too, and the board silently stops changing. Seen only as a growing/failing queue and WARNINGs in the PostgreSQL log. `0002:93`, `0003:24-29`, `0004:37-46`.
- MUST — Read-service side: the column names are string constants (`EAGLE_BOARD_ROW_COLUMN`) used to build all SQL, and the maps from filters / sort options / group options to columns. `svc/eagle-board-row/eagle-board-row.constants.ts:1-51`, `svc/board/query-dependencies/query-dependencies.constants.ts:6-69`, `svc/board/sql/board-query.sql.ts:95-107`, `svc/board/sql/board-filters.sql.ts:23-50`.
- MUST — The names in `change_log.changed_fields` are matched as plain strings against the columns a live query depends on. If SQL writes the new name while the service still knows the old one, a change to only that column no longer refreshes the queries that use it — stale boards, no error. Queries that select the missing column fail and retry every second (`Shared query fetch failed`). `0002:253-254`, `svc/board/query-dependencies/query-dependencies.utils.ts:122-128`, `svc/board/shared-queries/shared-query.ts:117-133`.
- NICE — The two sides deploy separately (the migration hits the database when the maintenance service starts; the read service reads those same tables), so a rename needs an add-new / switch service / drop-old sequence rather than one step.
- NICE — Several indexes are partial on `moose_id IS NOT NULL`, and every board query has that condition, so `moose_id` is special. `0006:10,15-16`, `svc/board/sql/board-query.sql.ts:22`.

A wrong answer would say: "PostgreSQL refuses the ALTER because the functions depend on the column", or "the TypeScript compiler catches every place".

---

## Q6 (CHANGE) — text of the keys, `kind` and `impact`

*I would like to change the text of the change-log keys and renumber `kind` and `impact`. What reads them, what breaks if the two sides disagree, how would I notice?*

- MUST — Keys are plain strings built in SQL: `fox:` `owl:` `boar:` `otter:` `eagle:` `wolf:` `hawk:` `elephant:` (flat-row keys), `preset:<id>`, `options:*`, `entities:*`, and `wolf:` / `hawk:` / `boar:` label keys built from the *table name*. The read service builds the same strings from each query's selection and matches by exact equality. There is no shared definition and no check. `0002:4-11`, `0003:421-426`, `0003:184`, `0002:326`, `0003:441-446,463-487`; `svc/eagle-selection/eagle-selection-keys.constants.ts:1-12`, `svc/eagle-selection/eagle-selection-keys.utils.ts:8-39`, `svc/board/shared-queries/query-change-notifier.ts:59-66`, `svc/eagles/entities/entity-version-subscriptions.constants.ts:1`.
- MUST — If they disagree nothing fails: change rows are still written and read (the "changes read" counter rises), but no live query is registered under the key, so nothing is refetched. Boards stay stale until some other change happens to hit them.
- MUST — `kind`: 0 = an eagle's row, 1 = a preset (saved selection), 2 = a source row (labels, filter options, "everything"). `impact` is a bit mask: 1 board, 2 entity data, 4 filter options; the column default is 3. They are number literals in SQL and constants in the service, which decides what to refresh from them; an unknown kind is ignored silently. `0001:57,63`, `0002:268,273`, `0003:38,184,422,451,492`; `svc/database/change-log/change-event.constants.ts:1-11`, `svc/board/query-dependencies/query-dependencies.utils.ts:130-150`, `svc/eagles/entities/entity-version-subscriptions.ts:100-111`.
- MUST — Both sides must change together, and the rollout has an overlap to handle: the SQL changes when the migration runs, each read-service instance changes when it is deployed, and rows in the old format stay in the log (up to the retention) and can still be read.
- NICE — `entities:*` (written by a rebuild and by the initial build, impact 2) is handled only by the entity-version subscriptions; no board query is registered under it, so it does not refresh boards. `0002:326`, `0005:54-57`, `entity-version-subscriptions.ts:103-106`.
- NICE — `otter:` keys are written but no query ever registers under them (there is no otter prefix on the service side). `0002:7`, `eagle-selection-keys.constants.ts:1-10`.
- NICE — Renaming the source tables `wolf`, `hawk` or `boar` would change keys by itself, because `TG_TABLE_NAME` is part of the key. `0003:441-446,482-487`.

A wrong answer would say: "there is a shared enum / contract, so a mismatch is a compile error or a constraint violation".

---

## Q7 (CHANGE) — a second instance of each service

*I want to run two instances of each service. Is that safe? What is shared, what is not, and what must clients or the load balancer respect?*

- MUST — Schema-owning service: safe. Migration runs are serialised by a session advisory lock (the second waits, then finds nothing to apply). `db/migrate/migrate.ts:15-37`, `db/migrate/migrate.constants.ts:11-13`.
- MUST — Its two jobs pick rows with `FOR UPDATE SKIP LOCKED`, so two workers never take the same queue row or delete the same log row; the sync itself is protected per eagle by an advisory lock. `0004:28-31,50-55,92-94`, `0002:89-91`.
- MUST — Read service: every instance is independent — its own polling cursor in memory, its own live queries, its own subscriptions; nothing is shared and nothing coordinates. Cost: each instance polls and runs its own copy of every distinct query, with its own connections (8 read by default + 1 for polling). `svc/database/change-log/database-change-monitor.ts:26`, `svc/board/shared-queries/shared-query-registry.ts:33-38`, `svc/config/service-config.schema.ts:6`, `svc/database/database-pool.constants.ts:12`.
- MUST — The list of entities a client watches lives with its WebSocket on one instance. The mutation that changes the list must be sent over that same socket; sent over plain HTTP (or landing on another instance) it fails with `ENTITY_VERSION_CHANGES_STREAM_REQUIRED`. `svc/api/graphql/resolvers/eagle-entity.resolver.ts:45-60`, `svc/eagles/entities/entity-version-subscriptions.ts:66-78`.
- NICE — Two clients on different instances can see the same change up to a poll interval apart (more if the instances read replicas with different lag); readiness is per instance. `svc/api/http/health.controller.ts:14-21`.
- NICE — The second maintenance instance adds up to 3 connections per database and a duplicate verify; health state is per process. `db/database/primary-database.constants.ts:2`, `db/health/health.ts:6-25`.

A wrong answer would say: "only one maintenance instance may run or queue rows are synced twice", or "the read instances share subscriptions through some pub/sub".

---

## Q8 (CHANGE) — writers switching to REPEATABLE READ

*The application that writes the source tables switches to REPEATABLE READ. Does the board care? What happens to its writes and to the board?*

- MUST — The sync function refuses to run under anything but READ COMMITTED (raises SQLSTATE 25001). `0002:82-84`.
- MUST — In a trigger that error is caught: the source write still succeeds, the affected eagles are put in the queue with reason `sync_failed`, and a WARNING is raised. `0003:24-29`.
- MUST — Result: no change of that writer is synced inside its own transaction any more; all of them wait for the queue worker (whose own statements are READ COMMITTED). Boards still become correct, but later, and the queue is permanently busy. `0004:20-36`, `db/maintenance/maintenance.constants.ts:3-8`.
- MUST — Why the rule exists: the sync takes the eagle's lock and must then read what the previous holder committed. Only READ COMMITTED gives the next statement a fresh snapshot; with a transaction-wide snapshot it would compute from old data and overwrite a newer flat row. `0002:86-93`.
- NICE — How to notice: queue rows with `queue_reason = 'sync_failed'`, and in the PostgreSQL log `board: sync of N eagles failed and was queued: board.sync_eagle_rows must run under READ COMMITTED isolation`. `0003:27`.
- NICE — Calling `board.rebuild()` or `board.count_stale_rows()` from such a session is *not* caught and simply fails. `0002:306`, `0004:84`.
- NICE — The read service's own REPEATABLE READ, read-only transactions are a separate matter and unaffected. `svc/database/database-connection.utils.ts:19-23`.

A wrong answer would say: "the writer's statements start failing", or "isolation level does not matter to a trigger".

---

## Q9 (CHANGE) — changing the signature of a board function

*I need to add a parameter to a board SQL function the maintenance service calls. What must change with it, and what happens at the next start if I only change the SQL?*

- MUST — The verify looks for three functions by *exact signature*: `board.sync_eagle_rows(text[])`, `board.sync_queued_eagles(integer)`, `board.delete_expired_change_log_rows(integer, interval)`. If a signature changes and this is not updated, "board objects installed" fails: at start the process exits after migrating; and with that check failed the queue state is not even read. `db/verify/verify.constants.ts:12-17`, `db/verify/verify.ts:36,50-53`, `db/maintain-realities.ts:26-33`.
- MUST — `CREATE OR REPLACE FUNCTION` with a different parameter list does not replace: it creates a second function next to the old one. The migration must drop the old one; otherwise the old function keeps being called, or (if the new parameter has a default) a call with the old arguments is ambiguous between the two. (PostgreSQL behaviour, not shown in the repository; the point to grade is "it is not replaced, drop the old one".)
- MUST — The callers: the job statement binds exactly one value (the row limit), reads a column named `handled_rows`, and treats "handled ≥ limit" as "run again at once" — the meaning of the return value is part of the contract. `db/maintenance/maintenance.constants.ts:3-15`, `db/maintenance/maintenance.ts:10-14`, `db/maintenance/job-loop.ts:13-19`.
- MUST — The change ships as a new migration (applied files are not re-run, no undo). `db/migrate/sql-migration-source.ts:12-14`, `db/migrate/migrate.ts:56`.
- NICE — SQL callers of the sync function to keep in step: the trigger path, the queue function, the rebuild, the stale-row count, the initial build; all use its integer result. `0003:25`, `0004:5`, `0002:306,322`, `0004:84`, `0005:43`.
- NICE — The same process migrates and then runs the jobs, so its SQL and its code change together; an older second instance still running would call the old signature. `db/main.ts:40,50`.

A wrong answer would say: "`CREATE OR REPLACE` swaps it in place, only the SQL file changes".

---

## Q10 (WHY) — the per-eagle lock before reading

*Why is a lock for the eagle taken before any source data is read, and why does the function insist on one isolation level?*

- MUST — Two transactions that change different source rows of the same eagle (one the eagle, one its moose) would each compute the flat row without seeing the other's uncommitted change; whichever writes last wins, and the row can be left without one of the changes for good. The lock makes syncs of one eagle run one after the other. `0002:13-16`, `0002:89-91`.
- MUST — It must be taken *before reading*: the second transaction waits for the first to commit, and only then runs the statement that reads the sources — under READ COMMITTED that statement gets a new snapshot which includes the first one's commit. Locking only around the write would protect the write but not the stale values already read. This is why the function rejects other isolation levels. `0002:82-84`, `0002:89-93`.
- MUST — It is a transaction-level advisory lock: held until the caller's transaction ends, so until the source change that caused the sync is itself committed.
- NICE — Keys are locked distinct and in sorted order, which avoids two batches with the same eagles locking them in opposite order. `0002:90-91`.
- NICE — The initial build skips these locks: it already holds table locks that exclude every other sync, and one lock per eagle in a single transaction would fill the server's lock table (the code comment says so). `0002:86-88`, `0005:22,27`.
- NICE — The lock is a blocking one — a sync waits, it is never skipped. The queue reason `eagle_locked` exists in the table's CHECK but no code writes it. `0001:77-78`.

A wrong answer would say: "the row lock of the upsert is enough", or "the lock stops two queue workers from taking the same queue row" (that is `SKIP LOCKED`).

---

## Q11 (WHY) — keys of the old row and of the new row

*Why does a change-log row carry the keys of the row before the change as well as of the new row?*

- MUST — Keys say which selections the eagle belongs to, and the read service refreshes only the live queries registered under a key found in the change. When an eagle moves from fox A to fox B, the queries selecting A must lose it and those selecting B must gain it. With the new keys only, A's boards would never be told and would keep showing it. `svc/board/shared-queries/query-change-notifier.ts:54-70`.
- MUST — In the code: `keys = selection_keys(new row) || selection_keys(previous row)`; for a deleted eagle the keys of the previous row. `0002:249-257`, `0002:273-276`.
- NICE — The previous row is read in the same statement that writes the new one, so "before" is exactly the state being replaced. `0002:109-114`.
- NICE — For a newly inserted flat row `changed_fields` is NULL, which the service treats as "any column may have changed"; for an update it lists the changed columns, so a query is refreshed only if it uses one of them. `0002:253-254`, `svc/board/query-dependencies/query-dependencies.utils.ts:122-128`.
- NICE — The eagle's own key is added once (the old side passes NULL for the eagle). `0002:251-252`.

A wrong answer would say: "the old keys are kept for audit or undo".

---

## Q12 (WHY) — reading the change log by transaction id

*Why does the read service read by transaction id and re-read rows it has already seen, instead of "sequence greater than the last one"?*

- MUST — Sequence numbers are given when a row is inserted, but rows become visible when their transaction commits, and that order differs. A transaction that took sequence 100 can commit after one that took 101. A reader that has seen 101 and asks for "> 101" never sees 100: a lost change, a board stale for good.
- MUST — The mechanism: each poll, in one snapshot, reads the id of the oldest transaction still open and then all log rows whose transaction id is at or after *the previous poll's* oldest-open id; rows whose sequence the previous poll already returned are dropped. `svc/database/change-log/change-log.queries.ts:5-13`, `svc/database/change-log/fetch-change-log.ts:9-21`.
- MUST — Why that is complete: anything a poll could not see belongs to a transaction that was still open (or not yet started) at that poll, so its id is at or after that poll's oldest-open id — the next poll's range covers it.
- NICE — Supported by the schema: `transaction_id xid8 DEFAULT pg_current_xact_id()` and an index on it. `0001:61,67`.
- NICE — The cost: while a transaction stays open on the database, the oldest-open id does not advance, so every poll re-reads every row written since and the "already seen" set grows; with a very long transaction the poll can hit its 5 s timeout. `svc/database/database-pool.constants.ts:14`.
- NICE — The first poll has no previous cursor and starts at the current oldest-open id; it replays no history. `fetch-change-log.ts:12`.

A wrong answer would say: "it does read `sequence > last`", or "transaction ids are there to group changes of one transaction".

---

## Q13 (WHY) — fetching once more after a change during a fetch

*Why is a query fetched again when a change arrives during its fetch? Why not cancel the running fetch? Any other case where a query decides to fetch again?*

- MUST — A fetch reads one snapshot taken when it started. A change that arrives during the fetch may not be in that snapshot, so its result cannot be trusted to include it. The "fetch required" flag is cleared when a fetch starts; an invalidation during the fetch sets it again but starts nothing (one fetch at a time); when the fetch ends the flag is checked and a new fetch starts. `svc/board/shared-queries/shared-query.ts:55-58,83-90,99-115`.
- MUST — The running fetch is not cancelled: its result is still delivered (if it differs from the last one) and then corrected by the next. Any number of changes during one fetch cost exactly one more fetch — under a steady stream of changes a cancel-and-restart would never finish. `shared-query.ts:85,135-152`.
- MUST — Second case: a selection by preset. Which fox / owl / boar keys the query depends on is known only after the fetch has expanded the preset. If the fetch brings keys the query was not registered under *and* any change was received while it ran, the query marks itself as needing another fetch — a change under those keys could not have been routed to it. `shared-query.ts:154-163`, `svc/board/shared-queries/query-change-notifier.ts:40-52`, `svc/board/shared-queries/shared-query-registry.ts:163-167`.
- NICE — Third case: a failed fetch is retried after a second (if polling works). `shared-query.ts:117-123`.
- NICE — A result equal to the previous one is not sent to clients. `shared-query.ts:143-148`.

A wrong answer would say: "the running fetch is aborted and restarted", or "the second fetch exists only as a retry for errors".

---

## Q14 (WHY) — statement-level triggers

*What does the system gain from triggers that fire once per statement?*

- MUST — One call sees all the rows the statement changed (the `old_rows` / `new_rows` transition tables), so the affected eagles are collected once, without duplicates, and synced in one set-based call. `0003:505-513`, `0003:85-121`.
- MUST — It makes the size decision possible: "more affected eagles than the limit → queue them instead of syncing now". A row-level trigger never knows how large the statement is. `0003:19-23`.
- MUST — Comparing the old and new sets lets a trigger ignore updates that touch no column the board uses. `0003:88-118`, `0003:146-153`.
- NICE — Row-level triggers would take the eagle lock and run the multi-join sync once per row.
- NICE — They are `AFTER` triggers, so the sync and its change-log rows are part of the writer's transaction and commit with it; and `ENABLE ALWAYS`, so they also fire for rows applied by replication (the verify fails if one is not "always"). `0003:506-515`, `db/verify/verify.constants.ts:21-23`.

A wrong answer would say: "they fire once per transaction", or "row-level triggers cannot be used here for permission reasons".

---

## Q15 (WHY) — why a queue, and why sync errors are caught

*Why is there a queue as well as the in-transaction sync? When does work go there, why is a sync error caught, and is every error caught?*

- MUST — Work is queued in exactly three cases: more affected eagles than the inline limit (`large_statement`); the inline sync raised an error (`sync_failed`); an entity-data change could not be written to the change log (`change_log_failed`). `0003:20-23`, `0003:24-29`, `0003:36-42`, `0001:77-78`.
- MUST — The error is caught so that a problem in the board can never make a write to the source tables fail; the work is not lost because the queue row is inserted in the same transaction as the source write. `0003:24-29`.
- MUST — The maintenance service drains the queue: per batch it syncs, logs an entity-data change for each eagle, and deletes the queue rows, in one transaction; a batch that fails is retried row by row, and rows that keep failing are counted and retried with a growing delay (10 s × attempts, at most 5 min). `0004:2-9`, `0004:11-18`, `0004:33-64`.
- NICE — Not every error is caught: finding the affected eagles, the insert into the queue itself, and the direct change-log inserts of some triggers (filter options, labels, presets) run outside any handler — an error there aborts the writer's statement. `0003:156`, `0003:21`, `0003:183-184`, `0003:421-430`, `0003:449-452`, `0003:491-493`.
- NICE — The queue has no uniqueness: one eagle can be queued many times; a batch syncs each distinct eagle once. `0001:70-79`, `0004:28`.
- NICE — `failed_attempts` counts failures of the queue worker only; a row queued because its inline sync failed starts at 0. `0001:80-81`.

A wrong answer would say: "the triggers only enqueue and all syncing goes through the queue".

---

## Q16 (WHY) — no fetch without working change polling

*Why does a subscriber get nothing until change polling works, and why is a failed fetch not retried on a timer during that time?*

- MUST — The gate: a live query fetches only if "polling is available", which is true only after a poll has succeeded and until one fails (or shutdown starts). `svc/board/shared-queries/shared-query.ts:83-90`, `svc/board/shared-queries/shared-query-registry.ts:45-48`, `svc/database/change-log/database-change-monitor.ts:40-42,92`.
- MUST — The reason: a result is only safe to hand out if every later change will be noticed. A successful poll establishes the position from which later polls read; a result fetched without that could be stale with nothing ever correcting it.
- MUST — What ends the wait: when a poll succeeds again, the changes it read are delivered first (marking queries as needing a fetch), then the monitor signals "available" and every pending fetch — live queries and entity versions — is resumed. `database-change-monitor.ts:71-101`, `svc/app/eagles.lifecycle.ts:43-52`, `shared-query-registry.ts:55-59`.
- NICE — During the outage a failed fetch only sets "fetch required"; no timer is started, so a database that is down is not hit by every query every second. `shared-query.ts:117-123`.
- NICE — Exception: a client joining a query that already has a result gets that cached result at once, even while polling is down — it can be stale. `shared-query.ts:45-53`.
- NICE — Entity-version fetches have the same gate; one-off queries (entities by id, lookups) do not. `svc/eagles/entities/entity-version-fetcher.ts:41-49,75-81`.

A wrong answer would say: "it is only to save load", or "the first result always comes from a cache".

---

## Q17 (WHY) — the migration lock

*Why does a migration run take its own database lock on a dedicated connection, and also release the migration tool's lock unconditionally? Why is that safe?*

- MUST — Two runs on one database (two instances starting, or a `migrate` run next to a `run`) must go one after the other. The run takes a session advisory lock; the second run waits for it. `db/migrate/migrate.ts:19-37`, `db/migrate/migrate.constants.ts:11-13`.
- MUST — A session lock belongs to one connection, so it is taken and released on a connection held for the whole run, not through the pool; and it disappears by itself when that connection dies, so a killed run never leaves it behind. `migrate.ts:24-36`.
- MUST — The migration tool's own lock is a table row that *stays set* when a run is killed and would block every later run. Since the advisory lock already guarantees no other run is active, freeing that row at the start of every run is always safe. `migrate.ts:52-54`.
- NICE — `bootstrap.sql` creates the schema first because the tool keeps its history table in it and does not create schemas. `eagles-db/sql/bootstrap.sql:2-3`, `migrate.ts:44-51`.
- NICE — The run needs two connections at once (the lock holder and the one that migrates); the pool allows 3. A pool of 1 would wait on itself. `db/database/primary-database.constants.ts:2`.
- NICE — The shutdown-signal handlers are installed only after the migrations, so a SIGTERM during a migration kills the process — exactly the "killed run" case. `db/main.ts:40-47`.

A wrong answer would say: "force-freeing the lock is a hack that can let two migrations run together", or "the advisory lock replaces the history table".

---

## Q18 (BEHAVIOUR) — the read service loses its database for two minutes

*What do clients with open subscriptions experience during and after? What do the health endpoints say? Must clients reconnect?*

- MUST — Each poll fails: polling is marked unavailable, an error is logged (`Database change polling failed`), the failed-poll counter rises, and the poll is retried every second. `svc/database/change-log/database-change-monitor.ts:52-62`.
- MUST — `/readiness` returns 503; `/liveness` stays 200 — the instance should get no new traffic but is not restarted. `svc/api/http/health.controller.ts:9-21`.
- MUST — Open subscriptions stay open and go quiet: no error is pushed, clients keep the last result they received, and no live-query fetch runs. `svc/board/shared-queries/shared-query.ts:87,117-123`.
- MUST — After recovery the service continues from the position it kept in memory: the first successful poll returns everything committed in between, the affected queries are refetched and pending fetches resumed, and clients receive the current result on the same subscription — no reconnect, no resubscribe. (Limit: the change-log retention.) `database-change-monitor.ts:26,71-101`, `svc/board/shared-queries/shared-query-registry.ts:55-59`.
- NICE — One-off queries fail during the outage with a masked error (`Request failed`, `INTERNAL_SERVER_ERROR`). `svc/api/graphql/graphql-errors.utils.ts:8-26`.
- NICE — A client that subscribes during the outage to a query someone already has open gets the cached (possibly stale) result; to a new query, nothing until recovery. `shared-query.ts:45-53`.
- NICE — Each failed attempt can take up to the connect / acquire timeout (10 s default) or the poll's statement timeout (5 s). `svc/config/service-config.schema.ts:8`, `svc/database/database-pool.constants.ts:14`.

A wrong answer would say: "subscriptions are closed with an error and clients must resubscribe", or "the liveness check fails and the pod restarts".

---

## Q19 (BEHAVIOUR) — a client closes its board during the fetch

*What happens to the running query, the connection, and other clients with the same board open?*

- MUST — Equal queries (after normalisation) are one shared query with several listeners. Closing the subscription removes this client's listener; if others remain, nothing else happens — the fetch continues and they get the result. `svc/board/shared-queries/shared-query-registry.ts:132-141`, `svc/board/shared-queries/shared-query-registry.utils.ts:20-21`, `svc/board/shared-queries/shared-query.ts:77-81`.
- MUST — If it was the last listener the shared query is disposed: its retry timer is cleared, the running fetch is aborted, it is unregistered from change notification and removed from the registry. `shared-query.ts:69-75`, `shared-query-registry.ts:168`.
- MUST — Aborting ends the physical database connection the fetch was using (it is not a polite cancel); the fetch then fails, and because the query is disposed that failure is neither logged nor retried. `svc/database/database-connection.utils.ts:12-28`, `shared-query.ts:117-120`.
- NICE — The server notices the dead client and stops the query thanks to `client_connection_check_interval` = 1 s set on every connection. `svc/database/database-pool.factory.ts:20`, `svc/database/database-pool.constants.ts:5`.
- NICE — The fetch-duration metric records it with status `read_cancelled`. `svc/database/database-query-fetcher.ts:35-37`.
- NICE — How the close arrives: the subscription stream's `return()` → `close()` → unsubscribe. A later subscriber to the same query starts a new shared query with no cached result. `svc/api/graphql/subscriptions/subscription-stream.ts:40-59`, `svc/api/graphql/subscriptions/query-subscription.utils.ts:9-10`.

A wrong answer would say: "the query runs to completion and the result is cached for the next client", or "closing one client cancels the fetch for everyone".

---

## Q20 (BEHAVIOUR) — one statement changes 10,000 eagle rows

*Walk through what happens inside the statement, afterwards on the database, and for clients. What if an eagle is deleted before its turn, or cannot be synced?*

- MUST — The trigger runs once. It collects the eagles whose board-relevant columns really changed; being more than the limit (200 by default), *none* is synced in the statement — all ids are inserted into the queue with reason `large_statement`, in the same transaction. `0003:85-121`, `0003:19-23`.
- MUST — The queue worker of the maintenance service then takes up to 500 queue rows per call, oldest first, each call one transaction: sync those eagles, write their change-log rows, delete the queue rows. A full batch is followed immediately by the next; otherwise it waits a second. So about 20 batches back to back. `0004:20-36`, `0004:2-9`, `db/maintenance/maintenance.constants.ts:3-8`, `db/maintenance/job-loop.ts:13-29`.
- MUST — Clients: boards do not change when the statement commits; they catch up batch by batch as each batch's change rows are polled, so an affected board may be refetched several times. Until then the board shows the old values.
- MUST — An eagle deleted meanwhile: the sync finds no source row, deletes its flat row and logs a delete with the old row's keys; the queue row is removed normally. `0002:259-264`, `0002:273-276`.
- MUST — An eagle that cannot be synced makes its batch fail; the batch is then redone one row at a time, the failing row gets `failed_attempts + 1` and a WARNING, stays in the queue and is retried later with a growing delay; the others go through. `0004:37-47`, `0004:50-64`, `0004:11-18`.
- NICE — The entity-data part is *not* limited: for an UPDATE that changed document columns, one change-log row per such eagle is inserted inside the statement. `0003:123-134`, `0003:32-38`.
- NICE — The detail view reads the source tables directly, so during the catch-up an entity's details can be newer than its board row. `svc/eagles/entities/eagle-entity.queries.ts:57-70`.
- NICE — Visible as queue size / oldest age (refreshed once a minute) and the queue-drain job's handled-rows counter. `db/metrics/metrics.ts:13-18,34-46`.

A wrong answer would say: "the first 200 are synced inline and the rest queued", or "the statement itself becomes slow because it syncs 10,000 eagles".

---

## Q21 (BEHAVIOUR) — a source table is dropped and created again

*What happens to the board, does anything report it, and how do we recover?*

- MUST — The triggers go with the dropped table and nothing puts them back: the triggers migration is recorded as applied and is not run again. Writes to the new table succeed with no error; the board is no longer told about them and silently goes stale. `0003:519-539`, `db/migrate/migrate.ts:56`.
- MUST — It is reported by the maintenance service's verify: the trigger count no longer equals the expected count, so the check "board triggers installed and always enabled" fails. On a running process (every 60 s): an error log, `/health` 503 and the check metric at 0 — the jobs keep running. At a start: the process exits. `db/verify/verify.constants.ts:1-2,18-23`, `db/verify/verify.ts:37-42,77-88`, `db/maintain-realities.ts:26-33`.
- MUST — Recovery has two parts: reinstall the triggers for that table (`board.install_source_triggers(...)` with the same arguments as the original install; it is safe to repeat), then `CALL board.rebuild()` to bring the flat table in line with everything that changed unseen. `0003:497-517`, `0002:284-328`.
- NICE — If the table was `herd.eagle`: the board's GIN index on it is gone as well (lookups by elephant become slow, not wrong), and a plain `DROP TABLE` is refused because the view `board.health` depends on it — with CASCADE the view is dropped too. `0007:60-61`, `0004:112-120`.
- NICE — The read service notices nothing: its polling works, readiness stays green.
- NICE — `SELECT * FROM board.trigger_status` shows what is installed now. `0004:103-110`.

A wrong answer would say: "the next start re-applies the migrations and reinstalls the triggers", or "writes to the table fail until the triggers are back".

---

## Q22 (BEHAVIOUR) — a migration run fails in the middle

*In what state is the database left, what do the two services do in that state, and what happens on the next start?*

- MUST — Each migration file runs in its own transaction: the file that fails leaves nothing behind, the files before it stay applied and recorded, and the next run continues with the failed file. (The initial build is written for this: "one transaction … fails as a whole … nothing is left half-built".) `0005:2-6`, `db/migrate/migrate.ts:44-58`.
- MUST — The initial build fails on purpose when it cannot lock a source table within 5 s (a busy table) or when the number of flat rows does not equal the number of eagles. `0005:5,8-10,22`, `0005:59-63`.
- MUST — The maintenance service in `run` mode: the failed migration ends the process with exit code 1 before verify and jobs start; its `/health` was already listening and answered 503 ("not yet") the whole time. `db/main.ts:29-56,58-62`, `db/health/health.constants.ts:6-10`.
- MUST — The state "tables, functions and triggers installed, flat table not built" is real: the triggers are already active, so source writes sync or queue their own eagles, but all other eagles are missing from the flat table and its indexes do not exist. The read service can already poll the (existing) change log, reports ready, and would serve that incomplete board. `0003:519-539`, `0006:7-16`, `svc/api/http/health.controller.ts:14-21`.
- MUST — A killed run: the advisory lock goes with the connection; the tool's lock row stays set and is freed at the start of the next run. Nothing to clean by hand. `db/migrate/migrate.ts:52-54`.
- NICE — The initial build replaces its own per-eagle change rows by a single `entities:*` row with entity-data impact only. On the read service that row refreshes watched entity versions; it does not refresh board queries that were opened before the build. `0005:54-57`, `svc/eagles/entities/entity-version-subscriptions.ts:103-106`.
- NICE — The initial build also empties the queue (except rows a worker holds) because everything was just synced. `0005:49-52`.

A wrong answer would say: "a failed migration leaves half of its objects and must be cleaned up by hand", or "the migration tool's stuck lock has to be cleared manually".

---

## Q23 (WHERE) — a board shows outdated data

*Where do I look and what do I run to find the faulty part of the chain, and how do I repair the data?*

- MUST — First decide which half is wrong: is the *flat row* in `board.eagle_row` wrong compared with the source tables (database side: trigger → sync → queue), or is the flat row right and the *client* not refreshed (change log → polling → live query)?
- MUST — Database side: `SELECT * FROM board.health` (triggers not "always", queued and failing eagles, oldest queued, last change, flat rows vs source rows); `SELECT * FROM board.trigger_status`; `SELECT * FROM board.missing_and_leftover_rows()`; the eagle's rows in `board.eagle_sync_queue`; and `CALL board.count_stale_rows(0)` — exact, but costs about a rebuild (it runs the real sync per chunk and rolls back). `0004:103-128`, `0004:68-87`.
- MUST — Change log: `SELECT * FROM board.change_log WHERE eagle_id = '…' ORDER BY sequence DESC`. Was a row written? Do its keys contain a key of the board's selection, and do its `changed_fields` contain a column the board filters, sorts or groups by? If not, the service correctly does not refetch that board. `svc/board/shared-queries/query-change-notifier.ts:59-66`, `svc/board/query-dependencies/query-dependencies.utils.ts:122-128`.
- MUST — Read-service side: `/readiness` and the gauge `eagles_bff_database_change_polling_available`; `eagles_bff_database_change_polls_total{status="failed"}`; logs `Database change polling failed` and `Shared query fetch failed`; `eagles_bff_shared_query_fetches_total{outcome}`. `svc/app/eagles.metrics.ts:47-53`, `svc/common/metrics/metrics.ts:17-39`, `svc/board/shared-queries/shared-query.ts:124-132`.
- MUST — Repair of wrong flat rows: `CALL board.rebuild()` — a top-level call (it commits per chunk), in a READ COMMITTED session; it writes change-log rows for what it fixed, so open boards refresh. `0002:284-328`, `0002:82-84`.
- NICE — Not a fault: a board lists only eagles with a moose (`moose_id IS NOT NULL`) and at most the result limit (10,000 by default) — compare `total` with `limitedCount`. `svc/board/sql/board-query.sql.ts:22,125-130`, `svc/board/query/board-tree.utils.ts:86-88`, `svc/config/service-config.schema.ts:9`.
- NICE — Restarting the read service repairs nothing on the database side; it only makes every board fetch afresh.
- NICE — The maintenance service's `/health` and `eagles_db_check_passed` show a missing or disabled trigger. `db/metrics/metrics.ts:27-32`.

A wrong answer would say: "restart the read service to clear its cache", without checking whether the flat row itself is wrong.

---

## Q24 (WHERE) — the queue keeps growing

*Where do I see it, how do I find out why, and does a health check turn red?*

- MUST — Metrics of the maintenance service: `eagles_db_queue_rows{state="queued"|"failing"}` and `eagles_db_queue_oldest_age_seconds` — refreshed only by the verify, once a minute; and for `job="queue drain"`: `eagles_db_job_handled_rows_total`, `eagles_db_job_failures_total`, `eagles_db_job_batch_duration_seconds`. `db/metrics/metrics.ts:5-46`, `db/metrics/metrics.utils.ts:36-44`, `db/verify/verify.constants.ts:1,30-34`.
- MUST — No health check turns red: the verify's checks are objects, triggers and indexes; the queue is reported as metrics only. `db/verify/verify.ts:34-48`.
- MUST — Why the rows are there: `SELECT queue_reason, failed_attempts > 0 AS failing, count(*), min(created_at) FROM board.eagle_sync_queue GROUP BY 1, 2`. `large_statement` = bulk writes arriving faster than the drain; `sync_failed` = the sync raises inside the triggers (the reason is in the PostgreSQL log as a WARNING); `change_log_failed` = the change-log insert failed. `0001:70-79`, `0003:21,27-28,40-41`.
- MUST — Why they do not go away: is a maintenance process in `run` mode alive at all (only it drains; a process that exited on a failed start-up verify drains nothing)? Its log line `A maintenance job failed`; and for failing rows the WARNING `board: queued eagle … could not be synced: …`, raised by the database. `db/main.ts:23-27,50`, `db/maintain-realities.ts:31-33`, `db/maintenance/job-loop.ts:21-26`, `0004:43,61`.
- NICE — Failing rows are retried one at a time with a delay of 10 s × failed attempts, at most 5 minutes; rows that never failed go first. `0004:11-18`, `0004:28-31,50-55`.
- NICE — The drain can also be waiting: a batch needs the advisory lock of each of its eagles, which a long writer transaction may hold. `0002:89-91`.
- NICE — `SELECT * FROM board.health` gives queued, failing and oldest in one row. `0004:112-116`.

A wrong answer would say: "the health endpoint turns red when the queue grows", or "the read service drains the queue".

---

## Q25 (WHERE) — the read service's readiness check fails

*What does the check look at, where is the reason, what are the likely causes, and is it the same as the other service's health check?*

- MUST — `/readiness` reports one thing: the last poll of the change log succeeded and shutdown has not started. It is not a database ping and says nothing about the schema's correctness. `svc/api/http/health.controller.ts:14-21`, `svc/database/change-log/database-change-monitor.ts:40-42`.
- MUST — So it is "not ready" from the start until the first successful poll, and from the moment a shutdown signal arrives. `database-change-monitor.ts:27,92`, `svc/app/eagles.lifecycle.ts:55-58`.
- MUST — The reason is in the log: `Database change polling failed` with the error, once per attempt (retry every second); and in `eagles_bff_database_change_polls_total{status="failed"}` / the poll-duration histogram. `database-change-monitor.ts:52-62`, `svc/common/metrics/metrics.ts:10-26`.
- MUST — Likely causes: the database is unreachable or the URL / credentials are wrong; the board schema is not installed yet (the poll reads `board.change_log`), so the maintenance service's migration has not run; the poll exceeds its 5 s statement timeout. `svc/database/change-log/change-log.queries.ts:8-13`, `svc/database/database-pool.constants.ts:14`.
- MUST — `/liveness` always answers ok, so it tells nothing here. `health.controller.ts:9-12`.
- NICE — While not ready the instance also fetches nothing for live queries — "not ready" means "no board updates from this instance". `svc/board/shared-queries/shared-query.ts:87`.
- NICE — The schema-owning service has a different endpoint, `/health` (port 3001 by default): 503 until its first verify (also during the start-up migrations) and whenever a verify check fails; the body lists the checks per database with details. `db/http/http-server.ts:11-18`, `db/health/health.ts:15-24`, `db/config/eagles-db-config.schema.ts:7`.

A wrong answer would say: "readiness pings the database / checks the connection pool", or "readiness reflects the schema verify".
