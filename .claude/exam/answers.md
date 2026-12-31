# Board system — documentation exam: answers

Answered from `docs/` (including `docs/decisions/`) and the five `SKILL.md` files only. No source code, SQL, tests or scripts were read. Short document names are used: `01` = `docs/01-overview.md`, `02` = `docs/02-board-database.md`, `03` = `docs/03-eagles-db.md`, `04` = `docs/04-board-api-service.md`, `05` … `10` likewise, `D001`–`D003` = the decision records, `skill:<name>` = that skill's `SKILL.md`.

---

## Q1 (CHANGE)

**Question:** I want boards to update faster, so I plan to cut the pause between the read service's checks for database changes from a quarter of a second to 50 ms, and while I am there also shorten the delay it waits after a failure. What does each of those two numbers really control, what else is affected by them, and will I be able to see the improvement in the metrics?

**Answer:**
1. The 250 ms is `POLL_INTERVAL_MS`: how often `DatabaseChangeMonitor` reads `board.change_log`. A change is seen "up to 250 ms late"; at 50 ms that part of the wait becomes up to 50 ms.
2. The cost of a smaller interval: more polls, each "two statements on the replica, from every pod, also when nothing changed". Five times as many polls per pod.
3. The poll is only one part of what a user waits for. The others are the queue (about a second, for queued eagles), replication lag, the poll's own duration, running the query again, and waiting for a pool connection. Cutting the poll does nothing for those.
4. The delay after a failure is one constant, `FAILED_FETCH_RETRY_DELAY_MS` (1 s), and it is listed as "retry after a failed fetch **or** poll". So it is not only the poll's retry: it is also the retry of a failed shared-query fetch. Smaller means "a database that is down is asked more often"; larger means slower recovery.
5. Since readiness turns 503 on the first failed poll and 200 on the next success, the retry delay also sets the shortest time a pod stays not ready after one failed poll. A board whose query always times out is "retried every second, each time running the query to the timeout", so a shorter delay raises that load too.
6. Metrics: `eagles_bff_database_change_polls_total` will rise faster and `eagles_bff_database_change_poll_duration_seconds` shows what each poll costs. The metric called "the delay a user sees", `eagles_bff_shared_query_refresh_duration_seconds`, is measured "from a change marking a query out of date until its new result is fetched", so it starts after the poll has already found the change and will not show the gain.
7. Other documents quote the 250 ms as a reason (the one-second drain interval is justified against it) and would need updating.

**Where the docs say it:**
1. `04` 3.1, 9; `10` 2.2.
2. `10` 2.2; `04` 9.
3. `09` section 4 step 6.
4. `10` 2.2 (the row "Retry after a failed fetch or poll, 1 s"); `04` 3.4 and 5.2.
5. `04` 7.9; `10` 2.2 (statement-timeout row). The "shortest time not ready" conclusion is (my inference, not stated).
6. `09` 3.1. That the refresh metric will not show the gain is (my inference, not stated) from its definition.
7. `03` 6.1; `09` 3.1 and step 6; `08` 6.

**Confidence:** MEDIUM

**What the docs do not say:**
- No metric is named that measures the poll wait itself or the end-to-end delay from commit to client. So "will I see the improvement" has no documented positive answer.
- Whether the 250 ms is measured from the start or from the end of the previous poll.
- Whether the entity version fetcher's "retried after one second" (`04` 6.4) uses the same constant.
- Nothing was measured: `08` 6 and `10` say every figure is computed from constants.

**How hard it was to find:** SEARCH

---

## Q2 (CHANGE)

**Question:** A statement that affects many eagles is not synced into the flat table straight away. I want to raise that threshold to 2,000. Where is the threshold set, in whose database session does it take effect, what exactly does it count, and what do I trade by raising or lowering it?

**Answer:**
1. The threshold is the SQL function `board.inline_limit()` (200), and "the setting `board.inline_limit` overrides it".
2. It is applied by `board.sync_or_queue_eagles`, which the triggers call inside the transaction of the statement that changed the source table. So it takes effect in the writer's (the replicator's) transaction, not in the database service or the API service.
3. It counts the eagles one statement affects, not the source rows it changed. A change to one row of another table (for example a moose) counts every eagle that refers to it.
4. Raising it: "more statements sync inside the writer's transaction: the writer's statement takes longer and holds more per-eagle locks until it commits".
5. Lowering it: more statements go through the queue and "their boards are behind by about a second more. At 0 every change is queued." While an eagle is queued, lists (flat table) can be behind detail views (source tables).
6. Changing the function's value is a new migration holding the whole function again; an existing migration is never edited.
7. The number 200 is also written in `01`, `02` and `09` (the `large_statement` explanation) and would have to follow.

**Where the docs say it:**
1. `10` 2.1; `02` 5.4.
2. `02` 5.4, 5.3 (the trigger functions are `SECURITY DEFINER` and run inside the writer's statement); `01` 3 step 3. That a setting must therefore be in force in the writer's session is (my inference, not stated).
3. `10` 4 ("the inline limit, which counts the eagles of one statement"); `01` 3 step 2 and 4.
4. `10` 2.1.
5. `10` 2.1; `01` 4.
6. `D001`; `06` 5.2.
7. `01` 3; `02` 2, 5.4, 9; `09` step 3.

**Confidence:** MEDIUM

**What the docs do not say:**
- How and where the setting `board.inline_limit` is set (per database, per role, per session), and whose session must carry it. The docs only say it "overrides" the function.
- Whether the count is per statement or per trigger function call when a table carries more than one function.
- Any measured cost at 2,000. `D002` mentions that one transaction holding a lock for every eagle can exhaust the server's lock table; whether 2,000 is anywhere near that is not said.

**How hard it was to find:** SEARCH

---

## Q3 (CHANGE)

**Question:** The change log is kept for a day. Disk is tight: can I cut the retention to ten minutes? Where is the retention defined, what depends on it, and what goes wrong (and how visibly) if it is too short?

**Answer:**
1. The retention is "the default of `board.delete_expired_change_log_rows`": the function's signature is `(integer, interval)` and the database service calls it with the row limit only, so the interval default applies. It is not service configuration.
2. The boards do not need it for correctness. The API service reads only rows written since the oldest transaction open at its previous poll; "it never reads old rows to catch up: after any gap in polling, every shared query fetches again and every watched eagle is checked again".
3. What it is for: the history a person has when asking "was this change logged" (operations step 5). With ten minutes, that diagnosis is only possible for ten minutes.
4. The one stated lower bound: "Do not set it below the longest transaction the replicator holds open."
5. The cleanup runs hourly, 10,000 rows a run (a full run repeats at once). With a ten-minute retention and an hourly run, rows would still live up to about 70 minutes unless the interval is changed too.
6. Changing the default is a new migration with the whole function again. If the argument list changes, a `DROP FUNCTION` of the old signature is needed, and the verify looks for the exact signature `(integer, interval)`.

**Where the docs say it:**
1. `10` 2.1; `10` 1 (functions row); `skill:change-board-sql` step 3 (reader table).
2. `10` 2.1 ("How short can the retention be?").
3. `10` 2.1; `09` step 5.
4. `10` 2.1.
5. `03` 6.1; `10` 2.1. The "about 70 minutes" is (my inference, not stated).
6. `D001`; `skill:change-board-sql` step 3; `10` 1.

**Confidence:** MEDIUM

**What the docs do not say:**
- Why the retention must not be below the longest replicator transaction, and what exactly goes wrong if it is. The rule is stated with no mechanism and no description of the symptom or of how visible it would be.
- How long the replicator's longest transaction is.
- How much disk a day of change log takes.
- Whether changing only a parameter's default counts as a signature change that needs a `DROP`.

**How hard it was to find:** SEARCH

---

## Q4 (CHANGE)

**Question:** A new source table must start influencing the board (say its `name` should be shown for each eagle). What are all the things I have to add or change so that changes to that table reach the board, and what happens if I only add the trigger?

**Answer:**
1. For the table itself, in a new migration: a trigger function `board.on_<table>_change` with the three steps (find changed rows that matter, find the eagles they concern, pass the ids to `board.sync_or_queue_eagles`), written like the existing ones (`SECURITY DEFINER`, fixed `search_path`, `RETURN NULL`, `REVOKE ALL ... FROM PUBLIC`), and a call to `board.install_source_triggers`, which creates three `ENABLE ALWAYS` triggers. The file starts with `SET LOCAL lock_timeout = '5s'` because it touches a source table.
2. The trigger count, in every place: `EXPECTED_TRIGGER_COUNT`, the two integration specs of the database service, `db/checks/board-expected-triggers.sql`, and the number 57 in documents `01`, `02`, `03` and `09`. Also the migration list in `migrate.integration.spec.ts`.
3. If the link from the new table to the eagle is not one the sync already uses, a new way to find the affected eagles is needed; the column skill stops there.
4. For the value itself, if it must be a flat-row column: the six places of `add-flat-row-column` (the table, `board.changed_fields`, `board.sync_eagle_rows` in five spots, the trigger comparison, the existing rows, and `EAGLE_BOARD_ROW_COLUMN` in the API service). How existing rows get the value is the owner's decision. Then a filter, group or sort option is a separate skill.
5. If "shown for each eagle" means the card: a board result holds eagle ids only and card data comes from `eaglesByIds` out of the source tables, with the entity stream telling clients when to fetch. Then the trigger must log a detail-data change (`board.log_entity_data_changes`), as the triggers of `herd.badger` and `herd."mooseEssence"` do.
6. Only the trigger and nothing else: the trigger count no longer matches, the first verify at the next start fails and ends the process ("a wrong count ends the service at start"); on a pod already running, `/health` turns 503 "although nothing is broken". And the trigger achieves nothing visible: a sync that finds no difference "costs a read and writes nothing", so nothing is logged and no board fetches again.
7. The initial build needs no change: it locks every table that has a Board trigger, so the new table joins that lock.

**Where the docs say it:**
1. `02` 5.1, 10; `skill:change-board-sql` steps 2 and 3; `06` 5.2.
2. `skill:change-board-sql` step 3 ("Adding or removing triggers") and step 5; `03` 5.3, 12; `D001`; `10` 1.
3. `skill:add-flat-row-column` step 0.3 and 0.4.
4. `skill:add-flat-row-column`; `02` 10; `04` 10; `08` 1.2.
5. `04` 6, 6.1; `02` 5.1, 5.5; `01` 4. That a new table would be handled this way is (my inference, not stated).
6. `skill:change-board-sql` step 3; `10` 1 (trigger-count row); `03` 3.3; `02` 4 (second property).
7. `02` 10; `10` 4.

**Confidence:** MEDIUM

**What the docs do not say:**
- There is no recipe for a new source table end to end: `add-flat-row-column` stops when the table has no trigger, and `change-board-sql` covers only the trigger part.
- How to add a value to the entity data (`EAGLE_ENTITY_DATA_SQL`) and its version, and what else must change for the entity stream. Only the existence of the mechanism is described.
- Whether the new table would also need `board.selection_keys` or a key prefix, and whether the monthly replacement of source tables includes new tables.

**How hard it was to find:** SEARCH

---

## Q5 (CHANGE)

**Question:** I want to rename one column of the flat table `board.eagle_row` (or drop one that is no longer needed). List everything that has to change with it, on the database side and in the read service. If I miss one place, does something fail loudly?

**Answer:**
1. Database side, in one new migration: the table (`ALTER TABLE ... RENAME COLUMN` / `DROP COLUMN`, written with the word `COLUMN`, or the metadata check cannot read it), the whole of `board.sync_eagle_rows` again (its select, the insert's column list and matching select position, and the `SET` list), the whole of `board.changed_fields` again (it writes column names as text), and the comparison in the trigger function of the source table the value comes from.
2. API service side: `EAGLE_BOARD_ROW_COLUMN`, and everything that uses the column: `FILTER_FIELDS`, `GROUP_FIELDS`, `SORT_FIELDS` and the SQL builders. Two statements write column names as plain text and are outside the metadata check: `bank-eagle-ids.queries.ts` and the otter part of `filter-options.sql.ts`.
3. Around the code: a new migration must be added to `migrate.integration.spec.ts`; `db/checks/local-expected.json` no longer matches (say so, do not edit by hand); integration tests that name the column.
4. Loud: `npm run typecheck` (the metadata check) fails when the table, the sync's insert and update lists, `board.changed_fields` and `EAGLE_BOARD_ROW_COLUMN` hold different columns, and when a board or count statement reads an undeclared column.
5. Not loud: the check reads text and does not run SQL. It does not check `computed_rows`, the value's position in the insert's select, the trigger of any source table other than `herd.eagle`, or the two text-written statements. A missed trigger comparison leaves a row old "until something else changes the eagle. No error."
6. Deployment is the dangerous part because the two services deploy separately: "a removed column that a deployed service still selects fails every board query of that service". Removing or renaming is not safe in either order: deploy the side that stops reading (the API service) first, then the side that stops writing.
7. A failing board query is not loud for users: the shared query is retried every second and the client keeps its last result with no error. It shows in `eagles_bff_query_fetch_duration_seconds` by `status`.

**Where the docs say it:**
1. `02` 9, 10; `skill:add-flat-row-column` steps 2.1–2.4; `skill:change-board-sql` step 0; `10` 1.
2. `04` 4.2, 10; `06` 5.1.
3. `skill:change-board-sql` step 5; `skill:add-flat-row-column` "After this skill".
4. `07` 3.1; `02` 9; `10` 1.
5. `skill:add-flat-row-column` step 4 ("What these three do not prove"); `10` 4; `06` 5.1.
6. `10` 1 (first row and "Order of deployment").
7. `04` 5.2, 7.7; `09` 3.1.

**Confidence:** MEDIUM

**What the docs do not say:**
- There is no procedure for renaming or dropping a column. The skills cover adding only; this answer is the add procedure read backwards.
- What happens to the indexes of `0006` on that column, to `board.selection_keys` if the column is an id column, and to the views `board.health` / `board.trigger_status`.
- How a rename can be deployed at all without a moment where one side has the old name (the "stop reading first" rule fits a drop, not obviously a rename).
- What an old API service does with a `changed_fields` name it does not know, beyond "ignored".

**How hard it was to find:** SEARCH

---

## Q6 (CHANGE)

**Question:** I would like to tidy the change log: change the text of the keys it stores (for example `fox:123` to `fox/123`), and renumber the `kind` and `impact` values. What reads those values, what breaks if the two sides disagree, and how would I notice?

**Answer:**
1. The API service reads all of them through constants: key prefixes through `EAGLE_SELECTION_KEY_PREFIX` (`fox:`, `owl:`, `boar:`, `wolf:`, `hawk:`, `elephant:`, `eagle:`, `preset:`), the special keys through `ALL_ENTITIES_KEY` (`entities:*`) and `ALL_FILTER_OPTIONS_KEY` (`options:*`), `kind` through `CHANGE_KIND`, and `impact` through `QUERY_IMPACT`.
2. The database writes them as plain text and plain numbers in several places: `board.selection_keys`, the trigger functions, the sync, `board.rebuild`, the initial build, `board.on_otter_change`. Each of those functions would need a new migration with its whole definition.
3. If the key text differs: "a query that selected by that kind never hears of a change to it. Silent."
4. If `kind` differs: "a kind the service does not know is matched to no query: the change is dropped silently." If `impact` differs: "a change reaches the wrong listeners, or none. Silent." If `entities:*` / `options:*` differ: after a rebuild clients are not told to fetch their watched eagles again, and filter options are not refreshed.
5. The compiler does not catch any of this, and the two services are deployed separately, so even a correct change has a window in which they disagree.
6. Noticing: there is no error and no failing health check. Polling still works, so `/readiness` stays 200 and `eagles_bff_database_changes_total` keeps rising. One would see boards that stay old, and find it by operations step 5 and step 7 (the row is in the log and on the replica, and the query was not run again).
7. People read these values too: the operations document tells an operator what `kind` 1 and `impact` 1/2/4 mean.

**Where the docs say it:**
1. `10` 1; `02` 10; `skill:change-board-sql` step 3 (reader table).
2. `10` 1; `02` 6; `D001`.
3. `10` 1 (key prefixes row).
4. `10` 1 (`kind`, `impact`, `entities:*` rows); `04` 6.5.
5. `10` 1 (introduction and "Order of deployment").
6. `09` steps 5 and 7; `04` 7.9. That readiness stays 200 is (my inference, not stated).
7. `09` step 5 and step 7; `02` 6.

**Confidence:** HIGH

**What the docs do not say:**
- How to deploy such a rename safely. The stated rule (stop reading first, then stop writing) does not obviously give an order for changing a format both sides use.
- Whether any automated test or check compares the two sides' values (the integration tests are not described at that level).
- Whether anything outside the two services reads the change log.

**How hard it was to find:** EASY

---

## Q7 (CHANGE)

**Question:** For availability I want to run two instances of each of the two services (the one that owns the schema and the read-only GraphQL one). Is that safe for each? What is shared between instances, what is not, and what must the clients or the load balancer respect?

**Answer:**
1. The API service: supported. "Each pod polls on its own and keeps its own shared queries; pods share nothing." All state is in memory in the pod.
2. Its cost: one more poll loop and up to one more read pool (8 connections by default) on the replica for each pod, and two pods each run their own copy of the same query.
3. What clients must respect: the entity stream and the `updateEntityVersionSubscriptions` mutation must go over the same WebSocket, so they reach the same pod. Sent over HTTP, or on a socket with no open stream, the mutation is refused (`ENTITY_VERSION_CHANGES_STREAM_REQUIRED`).
4. When an API pod restarts, its clients lose their connection; a client that connects and subscribes again gets a fresh result.
5. The database service: "not designed for; the owner decided on one pod", with no leader election. A second pod would not corrupt data: the migration run holds an advisory lock (the second waits, then finds nothing to do) and the drain and cleanup take rows with `FOR UPDATE SKIP LOCKED`. This is what makes the overlap of old and new pod during a rollout harmless.
6. What two database-service pods would change: "the health answer and the metrics would be reported twice, and nothing was tested with two". Each pod also takes up to three connections per reality on the primary.
7. The advisory lock needs a direct connection to the primary; it does not survive a connection pooler in transaction mode.

**Where the docs say it:**
1. `10` 3; `04` 9.
2. `10` 3, 2.2; `04` 9.
3. `10` 3; `04` 6.2, 7.3.
4. `09` 6.
5. `10` 3; `03` 7; `08` 3.
6. `10` 3; `03` 7.
7. `03` 4.3.

**Confidence:** HIGH

**What the docs do not say:**
- How many API pods run and how clients are spread over them: both are marked "To fill in the actual repo" (`09` 1, 7).
- Any load balancer requirement beyond "same socket" (timeouts, draining, what happens to open sockets when a pod turns not ready).
- Whether the real client reconnects by itself.

**How hard it was to find:** EASY

---

## Q8 (CHANGE)

**Question:** The application that writes the source tables is going to switch its transactions from the default isolation level to REPEATABLE READ. Does the board care? What happens to its writes and to the board, and how would we see it?

**Answer:**
1. Yes. `board.sync_eagle_rows` "refuses to run under any isolation level other than `READ COMMITTED`" (error `25001`). The design relies on the replicator writing under `READ COMMITTED`.
2. The writer's statements do not fail: `board.sync_or_queue_eagles` catches the refusal, raises a warning, and queues the eagles with the reason `sync_failed`.
3. The drain, which runs under `READ COMMITTED`, syncs them "about a second later". So every change that would have synced inside the writer's transaction now goes through the queue, and boards are behind by about a second more; lists can be behind detail views for that time.
4. The whole Board then depends on the single database-service pod: while it is down or restarting nothing drains the queue.
5. How to see it: rows in `board.eagle_sync_queue` with `queue_reason = 'sync_failed'`, `eagles_db_queue_rows` and `eagles_db_job_handled_rows_total` rising, `eagles_db_queue_oldest_age_seconds`, and warnings in the database log. No health check turns red: the queue is a measurement, not a check.
6. A side effect of going through the drain: the drain logs a detail-data change for every eagle it syncs, so every watched eagle among them has its version fetched again.
7. "No test covers this path."

**Where the docs say it:**
1. `02` 4.1.
2. `02` 4.1, 5.4; `10` 4.
3. `02` 4.1; `10` 4; `01` 4.
4. `03` 11. Applying it to this case is (my inference, not stated).
5. `09` 3.2 and step 3; `03` 5.4, 8.2. Which signals would move is (my inference, not stated) from those sections.
6. `02` 7; `skill:add-flat-row-column` step 0.5.
7. `02` 4.1.

**Confidence:** HIGH

**What the docs do not say:**
- Whether the other, unguarded parts of a trigger (the lookups, the queue insert, the direct change-log inserts) behave differently under a stricter level.
- Whether `failed_attempts` is touched for such rows, and whether the drain can keep up with the replicator's full write rate (the 500 a second is computed, not measured).
- What `SERIALIZABLE` would add beyond what is said for "a stricter level".

**How hard it was to find:** EASY

---

## Q9 (CHANGE)

**Question:** I need to add a parameter to one of the board's SQL functions that the maintenance service calls (for example the one that drains the queue). What has to change together with the function, and what happens at the next start if I only change the SQL?

**Answer:**
1. The SQL: a new migration file holding the complete `CREATE OR REPLACE` of the function, preceded by `DROP FUNCTION board.<name>(<old argument types>)`. Without the `DROP`, "the old one stays and both exist".
2. The database service reads the function in two places: `maintenance.constants.ts` calls `board.sync_queued_eagles(?)` and expects one value named `handled_rows`; `BOARD_CATALOG_SQL` in `verify.constants.ts` looks for the exact signature `board.sync_queued_eagles(integer)` (and `board.delete_expired_change_log_rows(integer, interval)`, `board.sync_eagle_rows(text[])`).
3. The job contract: a maintenance job's statement "must take the row limit as its one parameter and return a column named `handled_rows`". A new parameter the service must pass does not fit that shape as it is.
4. Also: integration tests call board functions by name and signature ("nothing but running them shows a stale call"); the new file goes into `migrate.integration.spec.ts`; `db/checks/local-expected.json` changes; search `scripts`, `tools`, `db`, `docs` and the other migrations for the name.
5. Only the SQL changed: "the verify reports `board objects installed` as failed, and the job fails every run."
6. At the next start that failed check is in the first verify, and a failed check in the first verify ends the process with a non-zero exit code, for all realities. The pod never becomes ready and restarts; the migration is already applied, so each restart fails the same way.
7. `check-migrations.mjs` catches a changed argument list without its `DROP`; it is run by hand, not by `npm run typecheck`.

**Where the docs say it:**
1. `D001`; `skill:change-board-sql` step 3.
2. `skill:change-board-sql` step 3 (reader table); `10` 1; `03` 5.1.
3. `03` 12, 6.1.
4. `skill:change-board-sql` steps 3 and 5.
5. `10` 1 (functions row).
6. `03` 3.3, 11. The restart loop is (my inference, not stated) from "the restart is the retry" and forward-only migrations.
7. `skill:change-board-sql` step 4; `08` 1.5.

**Confidence:** MEDIUM

**What the docs do not say:**
- What happens when the new parameter has a default and the old one-argument call still resolves: whether the job keeps working while only the verify fails.
- What an old pod still running during the rollout does when the signature changes under it (presumably the same failed check and failing job, but not stated).
- Whether the compiler or a unit test notices the mismatch between the SQL and the two constants. The docs imply not.

**How hard it was to find:** SEARCH

---

## Q10 (WHY)

**Question:** When the flat row of an eagle is recomputed, a lock for that eagle is taken first, before any source data is read. Why is the lock needed at all, why must it be taken before reading rather than around the write, and why does the function insist on one particular transaction isolation level?

**Answer:**
1. Why a lock: so that two syncs of one eagle never run at once. Without it, "two transactions that change the same eagle can each compute the row from data the other has not committed, and the later write can be the older picture. The row stays wrong until the eagle changes again."
2. It is a transaction-level advisory lock for each eagle (`board.eagle_lock_key`), taken in sorted order and kept until the transaction ends; a second sync of the same eagle waits for the first to commit.
3. Why before reading: "the lock must come first, so that the read sees what the transaction it waited for committed." Reading before the lock is "the same fault" as having no lock.
4. Why `READ COMMITTED`: "The lock gives the order; the isolation level makes the later sync see the earlier one's result." Under `READ COMMITTED` the statement after the lock sees everything committed up to that moment, including what the sync it waited for wrote.
5. Under a stricter level the sync "would compute from the picture it had before the wait, and could overwrite a newer flat row with older data without any error". So it refuses to run (error `25001`) and the eagles are queued instead.
6. What the lock does not cover: two transactions changing the two ends of one link at once. Each trigger misses the other's uncommitted row, and the row can stay wrong with nothing in the queue.
7. The initial build is the one caller that skips the locks, safe only because its table locks keep every other sync out.

**Where the docs say it:**
1. `02` 4.1; `10` 4.
2. `02` 4.1.
3. `10` 4 ("Reading before taking the lock").
4. `02` 4.1.
5. `02` 4.1; `10` 4.
6. `02` 4.2; `01` 7; `08` 2.1.
7. `02` 4.1; `D002`.

**Confidence:** HIGH

**What the docs do not say:**
- Why the locks are taken in sorted order (no reason is given).
- How `board.eagle_lock_key` is computed and whether two eagles can share a key.

**How hard it was to find:** EASY

---

## Q11 (WHY)

**Question:** A change-log row for an eagle carries the keys of the eagle's row as it was before the change as well as the keys of the new row. Why both? What would go wrong with the new keys only?

**Answer:**
1. A query is registered under the keys of its selection; a change is matched to queries by its keys. This first step discards every query whose selection has nothing in common with the changed eagle.
2. The row carries the keys before and after "so that a board the eagle just left is told too" (`board.selection_keys`).
3. The example: an eagle moves from fox 12 to fox 14; the change carries `fox:12` and `fox:14`. "This is why a board that just *lost* an eagle is told."
4. With the new keys only, the board that selects fox 12 would never be a candidate for this change, would not fetch again, and would go on showing an eagle that no longer belongs to it. There would be no error; it is the same silent kind of miss the docs describe for a key the query never hears of.
5. An insert or a delete has no list of changed fields and always affects a candidate query, but the query must first be found by key.

**Where the docs say it:**
1. `04` 4.1.
2. `02` 6.
3. `04` 4.1.
4. `04` 4.1; `10` 1 (key prefixes row). The description of the stale board is (my inference, not stated) but follows directly.
5. `04` 4.2.

**Confidence:** HIGH

**What the docs do not say:**
- Which keys the row of a deleted eagle carries (presumably the keys before, but not stated).
- How long the board would stay wrong (until some other change makes that query fetch again; not stated).

**How hard it was to find:** EASY

---

## Q12 (WHY)

**Question:** The read service does not remember "the last sequence number I saw" in the change log; it reads by transaction id and re-reads rows it has already seen. Why? What exactly would be lost with a simple "sequence greater than the last one" query, and what does the chosen design cost?

**Answer:**
1. A row gets its `sequence` when it is inserted, but becomes visible only when its transaction commits. Rows become visible in commit order, not insert order.
2. What would be lost: the changes of "a transaction that inserted early and committed late". Its rows appear below the highest sequence already seen "and would never be read". Those changes would be skipped with no error.
3. The chosen way: each row stores `transaction_id`. A poll asks for the oldest transaction still open now, reads every row written by a transaction at or after the oldest one that was open at the previous poll, drops the rows already handed out last time (`previousSequences`), and keeps the new answer and the sequences just read as the cursor.
4. Both statements run in one read-only, repeatable-read transaction so they see the same moment.
5. The cost: "rows are read more than once while an old transaction stays open". Every poll is two statements, also when nothing changed.
6. What it does not cost: memory growth. The remembered set holds only the rows of the last poll.

**Where the docs say it:**
1. `04` 3.2; `02` 6.
2. `04` 3.2; `10` 5; `01` 3 step 8.
3. `04` 3.2.
4. `04` 3.2.
5. `04` 3.2, 9.
6. `04` 3.2.

**Confidence:** HIGH

**What the docs do not say:**
- How large the re-read becomes when the replicator holds a transaction open for a long time (not measured).
- Which indexes of the change log serve this read ("the two indexes of the change log" are not described).

**How hard it was to find:** EASY

---

## Q13 (WHY)

**Question:** If a change arrives while a live query is in the middle of fetching, the query is fetched once more after the running fetch ends. Why is the running fetch's result not good enough, and why is it not simply cancelled and restarted? Is there any other situation in which a query decides by itself that it must fetch again?

**Answer:**
1. A shared query fetches one at a time. The out-of-date flag is cleared when a fetch starts, "so a change that arrives during the fetch is not lost: it sets the flag again", and when the fetch ends the query fetches once more.
2. Why the running result is not enough: the docs do not say it in so many words. The stated purpose is that the change must not be lost; the running fetch may have read before the change.
3. Why not in parallel: "an older result could arrive after a newer one and be sent last."
4. Why this is cheap: "a hundred changes during one fetch cause one more fetch, not a hundred." The price is that under a stream of changes "a slow board query is therefore always one fetch behind".
5. Why not cancel and restart: not addressed. Cancelling exists, but only for a query that is disposed or a service that shuts down.
6. Another case where the query marks itself out of date: presets. After every fetch the query replaces its registered keys with the ones the fetch used. "If the fetch brought **new** keys, and any change arrived while it ran, the query marks itself out of date again", because a change for a new key may have arrived before the query was registered under it.
7. Other reasons a query fetches again without a matched change: a failed fetch keeps it out of date and is retried after one second; and after any gap in polling every shared query fetches again.

**Where the docs say it:**
1. `04` 5.2.
2. `04` 5.2. The reading "it may have read before the change" is (my inference, not stated).
3. `10` 5.
4. `04` 5.2; `09` step 6.
5. `04` 5.5 (only what cancelling is used for).
6. `04` 4.3.
7. `04` 5.2, 3.4; `10` 2.1.

**Confidence:** MEDIUM

**What the docs do not say:**
- Why the running fetch is not cancelled and restarted. No reason is on record.
- An explicit statement that the running fetch's result can predate the change.

**How hard it was to find:** SEARCH

---

## Q14 (WHY)

**Question:** The triggers on the source tables fire once per statement, not once per row. What does the system gain from that, and what would it be unable to do with row-level triggers?

**Answer:**
1. The triggers are `FOR EACH STATEMENT`, run after the statement, and read all its old and new rows as tables (`old_rows`, `new_rows`).
2. Gain: "a statement that changes a thousand rows runs the function once and syncs the affected eagles in one call."
3. It fits how the tables are written: by the replicator, many rows in one statement.
4. With row-level triggers, "a statement that changes many rows would sync once for each row".
5. What it could no longer do: protect a large statement. "The inline limit, which counts the eagles of one statement, would no longer protect a large statement": each row would be a small sync inside the writer's transaction, and nothing would send the statement to the queue.

**Where the docs say it:**
1. `02` 5.2; `01` 3 step 1.
2. `02` 5.2.
3. `02` 5.2, 1.
4. `10` 4.
5. `10` 4. The second half of the sentence is (my inference, not stated) from `02` 5.4.

**Confidence:** HIGH

**What the docs do not say:** nothing missing.

**How hard it was to find:** EASY

---

## Q15 (WHY)

**Question:** The triggers already bring the flat table up to date inside the writer's transaction. Why is there a queue as well? In which cases does work go to the queue, why is an error during the sync caught instead of raised, and is every error in a trigger caught?

**Answer:**
1. Three cases go to `board.eagle_sync_queue`: a statement that affected more than 200 eagles (`large_statement`), a sync that raised an error (`sync_failed`), and a detail-data change that could not be logged (`change_log_failed`).
2. Why the large case is queued: "the writer is not slowed by a large sync".
3. Why a failed sync is caught: "The source tables belong to someone else; an error in the sync must not roll back their statement." Otherwise "a fault in the Board's own code would fail the replicator's statement". The error is caught, a warning is raised, and the ids are queued.
4. The same protection covers logging a detail-data change (`board.log_entity_data_changes`).
5. Not every error is caught. Unguarded: the lookups that find the affected eagles, the insert into the queue, and the change-log inserts of `board.on_preset_change`, `board.on_wolf_or_hawk_name_change`, `board.on_filter_option_source_change` and `board.on_otter_change`. An error there fails the writer's statement.
6. Two concrete ways to hit the unguarded part: the owner renames or drops a source column that a trigger compares; or a new `queue_reason` is written without changing the table's `CHECK`.
7. The price of the queue: a flat row can be behind until the queue is drained (about a second; a failing eagle is retried less and less often, up to once in five minutes).

**Where the docs say it:**
1. `01` 3 step 4; `02` 5.4; `09` step 3.
2. `02` 5.4.
3. `02` 5.4; `10` 4.
4. `02` 5.4.
5. `02` 5.4.
6. `10` 4; `10` 1 (`queue_reason` row).
7. `02` 5.4, 7, 9.

**Confidence:** HIGH

**What the docs do not say:**
- Why those parts are left unguarded (no reason is given).
- The reason for the drain logging an entity-data change for every drained eagle is marked "Reason to confirm with the owner".

**How hard it was to find:** EASY

---

## Q16 (WHY)

**Question:** A client that subscribes while the read service cannot read the change log receives nothing, not even a first result, until the polling works again; and a fetch that fails during that time is not retried on a timer. Why is fetching tied to change polling?

**Answer:**
1. The stated reason: while polling is down "**no shared query fetches**: a result fetched now could not be kept current". The service would not hear of the changes that follow it.
2. The operations document puts it as a guarantee: a pod whose polling is down "does not serve stale results as fresh ones: a shared query does not fetch while polling is down, and fetches again when polling returns".
3. The same rule holds for the entity version fetcher: "a version fetched now could not be kept current"; the waiting ids are fetched when polling is back.
4. Recovery is by event, not by timer: the cursor is kept, the first successful poll delivers what was missed, "and then the waiting queries resume" (`onPollingAvailable`, `resumePendingFetch`).
5. Readiness is tied to the same state, so the platform sees the pod as not ready for exactly the time subscriptions would get no result.
6. One nuance against the question's wording: a listener that joins a shared query that already has a result "gets it at once, with no SQL". The docs do not say this is different while polling is down, so only a query with no result yet gives the client nothing.

**Where the docs say it:**
1. `04` 3.4, 5.2.
2. `09` 2.1.
3. `04` 6.4.
4. `04` 3.4, 6.4; `10` 2.1.
5. `04` 7.9.
6. `04` 5.1.

**Confidence:** MEDIUM

**What the docs do not say:**
- That a failed fetch is "not retried on a timer" while polling is down. The docs give two separate rules (a failed fetch is retried after one second; no fetch while polling is down) and do not say how they combine.
- Whether a waiting client is told anything (an error, a status). By `04` 7.7 it seems not, but this case is not described.
- Why serving a possibly-stale first result with a marker was not chosen.

**How hard it was to find:** SEARCH

---

## Q17 (WHY)

**Question:** Running the migrations takes a database lock of its own on a dedicated connection, and on every run also releases the migration tool's own lock unconditionally. Why both, and why is the unconditional release safe?

**Answer:**
1. There are two locks. Knex's own lock is a row in `board.schema_migration_lock`. "When a run is killed in the middle, the row stays set, and Knex then refuses every later run."
2. The advisory lock belongs to a database session: "when the process dies, the database releases it by itself". It is taken on a connection of its own.
3. The order of a run: take the advisory lock, run the bootstrap, free the Knex lock (`forceFreeMigrationsLock`), apply the pending migrations, release the advisory lock.
4. Why both: the advisory lock is the one that really keeps two runs apart and cleans up after a crash; the Knex row is the tool's own and cannot be relied on after a kill.
5. Why the forced release is safe: "While it holds [the advisory lock], no other run can be active, so the Knex row can only be a leftover and is always safe to free."
6. What it gives: two runs on one database go one after the other; the second waits, then finds nothing to apply. That is what makes a rollout overlap of two pods harmless. The earlier Hasura setup had no lock between two pods.
7. A condition: the advisory lock needs a direct connection to the primary; it does not survive a connection pooler in transaction mode.

**Where the docs say it:**
1. `03` 4.3.
2. `03` 4.3, 4.1 (step 2).
3. `03` 4.1.
4. `03` 4.3. The summary sentence is (my inference, not stated).
5. `03` 4.3.
6. `03` 4.3, 7; `D001` ("Why", and the table "What Knex does and does not protect").
7. `03` 4.3.

**Confidence:** HIGH

**What the docs do not say:**
- Why the lock needs "a connection of its own" in so many words (it follows from it being a session lock, but is not spelled out).
- What happens when the advisory lock is taken through a transaction-mode pooler anyway (only that it "does not survive").

**How hard it was to find:** EASY

---

## Q18 (BEHAVIOUR)

**Question:** The read service loses its database for two minutes and then gets it back. What do clients with open board subscriptions experience during the outage and after it? What do the health endpoints report, and do clients have to reconnect or resubscribe to get correct data again?

**Answer:**
1. During the outage each poll fails, is logged, and is retried after one second. `getIsChangePollingAvailable()` is false and no shared query fetches; the entity version fetcher does not fetch either.
2. Clients with open boards keep their last good result and receive nothing new. A failing shared query "does not produce an error for the client".
3. A client that opens a board nobody else has open gets no result until polling is back; one that joins a shared query which already has a result gets that result at once.
4. `/liveness` stays 200. `/readiness` turns 503 on the first failed poll; `eagles_bff_database_change_polling_available` is 0 ("no board on this pod is being updated").
5. Afterwards: the cursor is kept, the first successful poll delivers what was missed, and the waiting queries resume. `10` adds that after any gap in polling "every shared query fetches again and every watched eagle is checked again". A new result is sent only if it differs from the last one. `/readiness` is 200 again on the first successful poll.
6. Reconnecting: nothing in the service's behaviour requires it. Every message is the complete result, so "a client that missed a message is correct again at the next one".
7. The database service is separate and uses the primary. If its database is also gone, `the verify ran` fails, `/health` is 503, jobs fail and retry at their interval, and it "recovers by itself when the database is back".

**Where the docs say it:**
1. `04` 3.4, 5.2, 6.4.
2. `04` 5.2, 7.7.
3. `04` 5.1, 7.9. Combining them for the outage is (my inference, not stated).
4. `04` 7.9; `09` 2.1, 3.1.
5. `04` 3.4, 7.9; `10` 2.1; `04` 5.2.
6. `04` 5.3. That no reconnect is needed is (my inference, not stated).
7. `03` 5.2, 3.4, 6.2.

**Confidence:** MEDIUM

**What the docs do not say:**
- What the platform does with a pod that is not ready for two minutes, and what happens to its open WebSockets. `10` 6 only says that when probes fail "the pod is restarted or taken out". If the pod is restarted, clients do lose their connection (`09` 6).
- Whether the real client reconnects by itself ("To fill in the actual repo").
- Whether the database pools reconnect by themselves after the outage (implied by "the first successful poll", not stated).
- Two sentences read differently: `04` 3.4 says the first successful poll "delivers everything that was missed", `10` 2.1 says the service "never reads old rows to catch up" and every query simply fetches again. Which one describes a two-minute gap is not clear.

**How hard it was to find:** SEARCH

---

## Q19 (BEHAVIOUR)

**Question:** A client closes its board while the query for that board is still running in the database. What happens to the running query, to the database connection, and to other clients that have the very same board open?

**Answer:**
1. Closing the subscription (or disconnecting) makes `graphql-ws` call `return()` on the stream; closing the stream removes its listener from the shared query.
2. If it was the last listener, the shared query disposes itself: "it cancels a running fetch, unregisters from the notifier, and removes itself from the registry".
3. Cancelling: the fetch's `AbortSignal` fires and `withReadOnlyTransaction` ends the database connection.
4. On the server: every connection sets `client_connection_check_interval` to one second, "so the server notices the closed connection and stops the running SQL within about a second instead of finishing it".
5. Other clients with the very same board: they share one `SharedQuery` (equal normal forms, whatever their `boardId`). The closing client was then not the last listener, so nothing is cancelled; the fetch finishes and its result goes to the others if it differs from the last one.
6. How to see it: `eagles_bff_query_fetch_duration_seconds` has the status `read_cancelled`.

**Where the docs say it:**
1. `04` 7.6.
2. `04` 5.2.
3. `04` 5.5.
4. `04` 5.5.
5. `04` 5.1, 5.2, 7.6; `01` 3 step 11. That the fetch simply continues is (my inference, not stated) from the "last listener" rule.
6. `09` 3.1.

**Confidence:** HIGH

**What the docs do not say:**
- Whether the read pool replaces the ended connection at once, and what that costs.
- What happens to the board's count and filter-options queries (they are separate shared queries; presumably each follows the same rule).

**How hard it was to find:** EASY

---

## Q20 (BEHAVIOUR)

**Question:** One UPDATE statement changes 10,000 rows of the eagle source table. Walk through what happens: inside that statement, afterwards on the database, and for clients watching affected boards. What if one of those eagles is deleted before its turn comes, or cannot be synced?

**Answer:**
1. Inside the statement: the trigger runs once, after it, with all old and new rows. It keeps the rows where a column the flat row uses differs; if none differ, it stops and nothing happens. Otherwise the affected eagles (the eagles themselves) exceed 200, so `board.sync_or_queue_eagles` puts their ids in `board.eagle_sync_queue` with the reason `large_statement`. No flat row is recomputed in the writer's transaction.
2. Afterwards: the database service calls `board.sync_queued_eagles(500)` every second. A call that handles a full 500 is followed at once by the next, so the backlog is worked through without waiting: about twenty calls back to back, each one transaction. `08` gives "500 eagles a second" as a computed, unmeasured figure.
3. Each drained eagle is synced the usual way: a change-log row for each flat row that really changed (with the changed fields and the keys before and after), plus a detail-data change for every drained eagle.
4. For clients: until an eagle's turn, lists (flat table) are behind detail views (source tables). As the drain commits, the API service picks the rows up at its next poll (after replication), and only queries whose keys and columns match fetch again, one fetch at a time, sending the complete result only if it changed. Because the drain logs a detail-data change for every eagle, every watched eagle among them gets its version fetched.
5. An eagle deleted before its turn: the sync "delete[s] the flat row of any requested eagle that no longer exists in the source" and logs it; if the delete's own trigger already removed the row, the sync finds no difference and writes nothing.
6. An eagle that cannot be synced: if the chunk fails, each of its eagles is synced alone "so one bad eagle does not hold back the rest"; the failing one gets `failed_attempts` raised and is retried alone later, 10 seconds for each failed attempt, 5 minutes at most. A warning naming the eagle is in the database log.
7. Visible as: `eagles_db_queue_rows` (all, and failed before), `eagles_db_queue_oldest_age_seconds`, `eagles_db_job_handled_rows_total`. Health stays green: a queue with rows is normal.

**Where the docs say it:**
1. `01` 3 steps 1–4; `02` 5.1, 5.2, 5.4.
2. `03` 6.1, 6.2; `02` 7; `10` 2.1; `08` 6. "About twenty calls" is (my inference, not stated).
3. `02` 4, 6, 7.
4. `01` 4; `04` 3, 4, 5.2, 6.5; `skill:add-flat-row-column` step 0.5.
5. `02` 4 (step 4 and the second property). The second half is (my inference, not stated).
6. `02` 7; `09` step 3; `10` 2.1.
7. `09` 3.2; `03` 5.4, 8.2.

**Confidence:** MEDIUM

**What the docs do not say:**
- Whether the trigger logs the detail-data change inside the big statement, or only the drain does.
- Whether a queue row is removed when its eagle no longer exists, and whether an eagle can be in the queue more than once.
- How many times a watched board is fetched while the twenty chunks land, and what that costs (nothing measured).
- Whether the insert of 10,000 queue rows noticeably slows the writer.

**How hard it was to find:** SEARCH

---

## Q21 (BEHAVIOUR)

**Question:** One of the source tables is dropped and created again (for example by a reload of the source data). What happens to the board from that moment, does anything report it, and what has to be done to recover?

**Answer:**
1. The Board's triggers on that table go with it. "No change to it reaches the flat table from then on." Boards show old data and no error appears on them. (This is a known monthly event for the source tables.)
2. It is reported by the database service: the verify, every minute, finds that the trigger count is not the expected one. The check `board triggers installed and always enabled` fails, `/health` answers 503, `eagles_db_check_passed` for that check is 0, and the pod turns not ready within a minute.
3. The service repairs nothing: "a missing trigger is reported; it is not put back."
4. By hand: `SELECT * FROM board.health;` and the count from `board.trigger_status` (operations step 2). This is "the first thing to rule out when everything is frozen".
5. Recovery, part one: "a new migration that installs the triggers again" is "the only way to put back triggers that were lost". It is a code change and a deploy; the operation is not designed yet, and the skill `change-board-sql` stops at this case.
6. Recovery, part two: the changes made while the triggers were missing are still not in the flat table, so "a rebuild is needed as well" (`CALL board.rebuild();`, or per `D002` a new migration that builds again; never re-run or edit `0005`).
7. Restarting the database service does not help: it "does not rebuild rows or triggers".

**Where the docs say it:**
1. `10` 4; `08` 1.1; `01` 7.
2. `03` 5.1, 5.5, 8; `09` 2.2, 6; `08` 1.1.
3. `03` 5.1, 11.
4. `09` step 2.
5. `09` 5; `08` 1.1; `skill:change-board-sql` step 0.
6. `09` 5; `D002` ("What you must do because of this").
7. `09` 5.

**Confidence:** HIGH

**What the docs do not say:**
- What happens when the not-ready pod restarts: by `03` 3.3 a failed check in the first verify ends the process, which would stop the queue drain and cleanup for every reality until the migration ships. The docs do not draw this conclusion.
- Whether the API service shows anything (its readiness stays 200 as far as the docs go; not stated for this case).
- What happens to the Board's one index on a source table (`0007`) when that table is replaced.
- Who is called, and who may run the rebuild on production ("To fill in the actual repo").

**How hard it was to find:** EASY

---

## Q22 (BEHAVIOUR)

**Question:** On a first install the migration run fails in the middle (for example the step that fills the flat table cannot get its locks, or the process is killed). In what state is the database left, what do the two services do in that state, and what happens on the next start?

**Answer:**
1. All pending migrations of one run are applied in a single transaction, so "the tables, the functions, the triggers, the build and the indexes commit together, or none of them exists. There is never a database in which the triggers are live and the flat table is half built."
2. The locks case: the build's `SHARE` locks are taken with a 5 second timeout; on a busy table the migration fails at once. "The process ends and the pod's restart is the retry."
3. The killed case: shutdown signals are registered only after the migrations, so a signal during them "ends the process at once, and the open migration transaction rolls back". A startup check that gives up too early does the same: "the whole install rolls back, and the next start begins it again".
4. What can be left behind: Knex's own lock row (it "stays set" after a kill), which the next run frees under the advisory lock; the advisory lock itself is released by the database when the process dies. The bootstrap, which creates the `board` schema, runs before the Knex run.
5. The database service in that state: a failed migration throws, the process exits non-zero, and it never became ready (`/health` was 503 from the start, check `the database was verified` not passed). Realities are migrated one after another, so a failure stops before the next reality, and the realities already migrated get no maintenance because the process ended.
6. The API service in that state: it "needs a database in which the database service has already installed the `board` schema". The check that would make it refuse to serve (reading the migration record at start) "is not built yet".
7. Next start: the whole install begins again. Source writes wait again for its whole length.

**Where the docs say it:**
1. `D002` ("Why"); `03` 4.4; `D001`.
2. `D002` ("Details that are easy to break"); `10` 2.1.
3. `03` 3.2 (step 4); `D002`.
4. `03` 4.3, 4.1.
5. `03` 3.2, 3.3, 4.5, 11; `09` 2.2.
6. `07` 4; `D002`.
7. `D002`; `09` 6.

**Confidence:** MEDIUM

**What the docs do not say:**
- Whether the bootstrap's `board` schema and Knex's own tables survive the rollback (the bootstrap runs before the migration transaction, so probably yes; not stated).
- What exactly the API service does against a database with no board tables. From `10` 1 one would expect every poll to fail, `/readiness` 503 and no board served, but this case is not described.
- Whether writers that waited on the locks simply continue after the rollback.
- How long a pod's startup check must allow on production volumes (not measured).

**How hard it was to find:** SEARCH

---

## Q23 (WHERE)

**Question:** A user reports that a board shows an eagle with outdated data (or does not show an eagle it should). Where do I look, and what do I run, to find out which part of the chain is at fault? How do I repair the data once I know?

**Answer:**
1. Follow `docs/09-operations.md` section 4, along the path of the change, on the primary of the reality. Step 1 sorts the case: nothing changes anywhere (steps 2, 5), changes are late (step 6), one eagle wrong (step 3), eagle right in the data but missing from one board (step 7).
2. Triggers (step 2): `SELECT * FROM board.health;` and the count from `board.trigger_status`; it must be 57 with none not-always. Fewer means the source tables were replaced.
3. Queue (step 3): `SELECT ... FROM board.eagle_sync_queue WHERE eagle_id = ...`. No row: go on. `failed_attempts` 0 and old: the drain is not running (pod up? `eagles_db_job_failures_total`). Above 0: its sync fails; the reason is a warning in the database log.
4. Flat row (step 4): `SELECT updated_at, * FROM board.eagle_row WHERE eagle_id = ...` and compare with the source. Wrong and not queued: the overlap case, or a missing trigger comparison.
5. Change log and replica (step 5): the last rows of `board.change_log` for the eagle on the primary, the same query on the replica, and `now() - pg_last_xact_replay_timestamp()` for the delay. Then the API service: `eagles_bff_database_change_polling_available` must be 1 and `eagles_bff_database_changes_total` rising; the pod's log says why polls fail.
6. One board only (step 7): more eagles than `HERD_BOARD_RESULT_LIMIT` (`total` and `limitedCount` differ), `isTimeCritical` alone, a preset selection, or a query whose declared columns miss the changed column (a defect: record the query and the column). Reconnecting the client confirms the data is right; it is not a fix.
7. Repair (section 5): any later change to the eagle corrects its row; `CALL board.rebuild();` recomputes every flat row, 500 eagles to a transaction, without locking the source tables; `CALL board.count_stale_rows(NULL);` only counts; lost triggers need a new migration and then a rebuild; restarting the database service takes up the queue again and repairs nothing else.

**Where the docs say it:**
1. `09` 4, step 1.
2. `09` step 2.
3. `09` step 3.
4. `09` step 4; `02` 4.2.
5. `09` step 5.
6. `09` step 7; `05` 3.2.
7. `09` step 4, section 5.

**Confidence:** HIGH

**What the docs do not say:**
- How to re-sync one single eagle by hand. The design says "any stale row is repaired by syncing its eagle again" (`02` 4), but the only documented repair without a source change is the full rebuild.
- Who may run these on a production primary, and where the logs are read ("To fill in the actual repo").
- Thresholds: what delay counts as "late".

**How hard it was to find:** EASY

---

## Q24 (WHERE)

**Question:** The sync queue keeps growing. Where do I see that, how do I find out why the rows are there and why they are not going away, and does any health check turn red because of it?

**Answer:**
1. Where: the database service's metrics, per reality: `eagles_db_queue_rows` by `state` (all, and those that failed before) and `eagles_db_queue_oldest_age_seconds` ("how far behind the oldest waiting eagle is"). They are read at each verify, so they refresh once a minute.
2. Normal versus not: "A queue with rows in it is normal: a large statement puts its eagles there, and they are synced within about a second. A queue whose oldest age keeps growing is not."
3. Why the rows are there: the column `queue_reason` in `board.eagle_sync_queue`: `large_statement` (more than 200 eagles in a statement), `sync_failed` (the sync inside the writer's transaction failed, which includes a writer under a stricter isolation level), `change_log_failed` (a detail-data change could not be logged).
4. Why they are not going away, rows with `failed_attempts` 0: the drain is not running. Check that the database service's pod is up, and `eagles_db_job_failures_total`; `eagles_db_job_handled_rows_total` and `eagles_db_job_batch_duration_seconds` show whether and how fast it works.
5. Rows with `failed_attempts` above 0: their sync fails; they are retried with a growing delay (10 s for each failed attempt, 5 minutes at most), and "the reason is in the database log, as a warning that names the eagle".
6. Health: no. "The queue state is a measurement, not a check... A queue with rows in it is normal and never makes the pod not ready." The API service's `/readiness` looks only at polling.
7. Single point: while the one database-service pod is down or restarting, nothing drains the queue.

**Where the docs say it:**
1. `09` 3.2; `03` 5.4, 8.2.
2. `09` 3.2.
3. `09` step 3; `02` 5.4, 4.1.
4. `09` step 3, 3.2.
5. `09` step 3; `02` 7; `10` 2.1.
6. `03` 5.4; `04` 7.9.
7. `03` 11.

**Confidence:** HIGH

**What the docs do not say:**
- What to do when rows simply arrive faster than 500 a second can drain them (the figure is computed, not measured, and no remedy is given).
- Any alert threshold for the queue ("To fill in the actual repo").
- How to clear a row that will fail forever.

**How hard it was to find:** EASY

---

## Q25 (WHERE)

**Question:** The readiness check of the read service is failing. What exactly does that check look at, where do I find the reason, and what are the likely causes? Is it the same thing as the health check of the service that owns the schema?

**Answer:**
1. `GET /readiness` answers 200 "while change polling works: the last poll succeeded and the service is not shutting down". Otherwise 503. It is the same state as the metric `eagles_bff_database_change_polling_available` (`getIsChangePollingAvailable`).
2. It turns 503 on the first failed poll and 200 again on the next success; a failed poll is retried after one second. `/liveness` is always 200.
3. Where the reason is: "the pod's log says why each poll fails". `eagles_bff_database_change_polls_total` by `status` and `eagles_bff_database_change_poll_duration_seconds` show how often and how slowly.
4. Likely causes the docs name: the replica cannot be reached; a slow replica makes the poll exceed its 5 second statement timeout ("each failure turns the pod not ready and stops fetching until the next success"); the columns of `board.change_log` differ from what the service selects ("every poll fails"); the service is shutting down.
5. Not a cause: a replica that is merely behind ("`/readiness` stays 200"), and a pile of slow board queries (the monitor has its own pool with one connection).
6. What it means for users: no shared query fetches while it is 503, so boards on this pod are not updated and a new subscription would get no result.
7. It is not the same as the database service's `/health`. That one answers from the last verify of every reality (the verify ran, board objects installed, 57 triggers always enabled, no invalid index), on the primary, once a minute. The two services do not talk to each other; lost triggers turn `/health` red and leave `/readiness` green.

**Where the docs say it:**
1. `04` 7.9; `09` 2.1; `07` 4.
2. `04` 7.9, 3.4.
3. `09` step 5, 3.1.
4. `04` 3.4; `10` 2.2 (poll statement timeout); `10` 1 (change-log columns row); `04` 7.9.
5. `09` 6; `04` 3.3.
6. `04` 7.9; `09` 2.1, 3.1.
7. `03` 5.1, 8.1; `09` 1, 2.2. The last clause is (my inference, not stated).

**Confidence:** HIGH

**What the docs do not say:**
- What `/readiness` answers between start and the first poll (the metric is "1 after a successful poll, 0 otherwise", which suggests 503; not stated).
- Where the logs are read in production, and what the platform does with a not-ready pod and its open sockets.
- Whether a database with no `board` schema at all is reported the same way.

**How hard it was to find:** EASY
