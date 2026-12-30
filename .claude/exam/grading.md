# Board system — documentation exam: grading

Graded `answers.md` (written from the docs only) against `answer-key.md` (written from the code only).
Source code was opened only to settle disagreements between the two and to check doubtful key claims.
No tests, builds or database connections were run.

## How the statuses are used

- COVERED — the main claim of the MUST bullet is stated correctly. "COVERED (thin)" means the main claim is
  there but a sub-fact of the bullet is not; the sub-fact is named and also listed in summary part 4.
- MISSING — the main claim is not stated.
- WRONG — the answer contradicts the bullet, and the code confirms the key.
- KEY DOUBTFUL — the code contradicts the key. Excluded from the totals.
- EXTRA-WRONG — a statement in the answer, not in the key, that the code shows to be false.
- Cause of a gap: (a) the code already shows it, the docs could state it; (b) only a test on a real
  database or service could prove it; (c) only the owner or production could know.

## Tie-breaks decided from the code

**T1. Does one migration run apply its files in one transaction, or one transaction for each file? (Q22)**
The answer is right, the key is wrong. `packages/eagles-db/src/migrate/migrate.ts:44-56` calls
`database.migrate.latest(migratorConfig)` with no `disableTransactions` and no per-migration
`config.transaction` (`sql-migration-source.ts:10-15`). The installed Knex is 3.3.0;
`node_modules/knex/lib/migrations/migrate/Migrator.js:80-98` computes `transactionForAll` and, when every
pending migration uses a transaction, runs the whole batch inside one `this.knex.transaction(...)`. So all
pending files commit together or not at all. Key Q22 MUST 1 and MUST 4 are KEY DOUBTFUL.

**T2. After a gap in polling, does the service catch up from the change log, or does every query fetch
again? (Q3, Q13, Q18)** The key is right, the docs are wrong. The cursor is kept across failed polls
(`database-change-monitor.ts:26`, set only at `:91` after a successful poll), so the first poll after a gap
reads every row with a transaction id at or after the cursor's (`fetch-change-log.ts:9-13`) — it does read
old rows to catch up. When polling returns, `onPollingAvailable` only calls `resumePendingFetch`
(`eagles.lifecycle.ts:48-51`, `shared-query-registry.ts:55-59`), which is `fetchIfRequired`, and that returns
at once unless `isFetchRequired` is already set (`shared-query.ts:60-62,83-90`). The entity version fetcher
resumes only ids already queued (`entity-version-fetcher.ts:30-32,41-43`). Nothing marks every query out of
date. So a change-log row deleted before a pod read it is a lost invalidation. The sentence in
`docs/10-change-impact.md` 2.1 (lines 52-57: "It never reads old rows to catch up: after any gap in polling,
every shared query fetches again and every watched eagle is checked again. So the retention is not needed for
correctness of the boards.") is false.

**T3. "A new migration is the only way to put back lost triggers" (Q21).** `board.install_source_triggers`
is an ordinary function that uses `CREATE OR REPLACE TRIGGER` and can be called again with the same arguments
(`0003:497-517`). As a technical statement "the only way" (`docs/09-operations.md` section 5, line 223) is
overstated; as a process rule it may be the owner's choice. Not counted as wrong; flagged.

**T4. `CALL board.count_stale_rows(NULL)` against the key's `(0)` (Q23).** The parameter is `INOUT` and is
set to 0 inside (`0004:70-76`); both work. No disagreement.

---

## Q1 (CHANGE) — poll interval and retry delay — PARTIAL, 3/4

- MUST 1, interval is the pause after a poll finishes, polls never overlap — MISSING. The answer says "how
  often" and lists "from the start or from the end of the previous poll" as not documented. Cause (a):
  `database-change-monitor.ts:44-68` is a sequential loop that waits after each poll.
- MUST 2, failure delay is one constant shared by three users — COVERED (thin). The answer has two of the
  three (poll, shared-query fetch) and lists the entity version fetcher as unknown. Cause (a):
  `entity-version-fetcher.ts:51-56` uses the same `FAILED_FETCH_RETRY_DELAY_MS`.
- MUST 3, a lower interval does nothing for queued changes — COVERED.
- MUST 4, cost is more read-only transactions, correctness unaffected — COVERED (thin). The dedicated pool of
  one connection and the 5 s timeout are not in this answer (the docs have them, see the answer to Q25).
- NICE: 1/2.

## Q2 (CHANGE) — the inline sync limit — FULL, 5/5

- MUST 1, `board.inline_limit()`, setting, default 200 — COVERED.
- MUST 2, read in the writer's session — COVERED (thin). How and where to set the setting, and that setting
  it on the maintenance connection does nothing, are not documented (the answer says so). Cause (a) for the
  mechanism (`0003:4-7,14-23`: `current_setting` read inside the trigger), (c) for which role or database the
  replicator's session uses.
- MUST 3, counts affected eagles, not rows — COVERED.
- MUST 4, raising it: slower writer, locks held to commit — COVERED.
- MUST 5, lowering it: more queued, board lags — COVERED.
- NICE: 0/2.

## Q3 (CHANGE) — change-log retention — UNSAFE, 2/4

- MUST 1, retention is the function's default, job passes only the batch size, hourly — COVERED.
- MUST 2, a row deleted before a pod read it is a lost invalidation — WRONG. Answer: "The boards do not need
  it for correctness. The API service reads only rows written since the oldest transaction open at its
  previous poll; 'it never reads old rows to catch up: after any gap in polling, every shared query fetches
  again and every watched eagle is checked again'." Doc cited: `10` 2.1 ("How short can the retention be?").
  See T2. Cause (a).
- MUST 3, retention must exceed replica lag plus the longest polling outage — WRONG. Answer: "What it is for:
  the history a person has when asking 'was this change logged'", with the replicator's longest transaction
  as "the one stated lower bound". Doc cited: `10` 2.1. A developer following this would cut the retention to
  ten minutes and lose invalidations after any polling outage longer than that. Cause (a) for the rule,
  (c) for the numbers (replica lag, longest outage to survive).
- MUST 4, age counts from the start of the writing transaction — COVERED (thin). The bound is stated ("Do not
  set it below the longest transaction the replicator holds open") with no mechanism; the answer lists the
  mechanism as missing. Cause (a): `0001:62` (`changed_at DEFAULT now()`), `0004:93`.
- NICE: 1/2.

## Q4 (CHANGE) — a trigger on a new source table — FULL, 5/5

- MUST 1, new migration calling `board.install_source_triggers` — COVERED.
- MUST 2, raise the expected trigger count by 3, or the start-up verify ends the process — COVERED.
- MUST 3, trigger function follows the existing shape — COVERED.
- MUST 4, `SECURITY DEFINER`, fixed `search_path`, revoke from PUBLIC — COVERED.
- MUST 5, the trigger alone changes nothing; sync, column places, existing rows — COVERED.
- NICE: 1/2.

## Q5 (CHANGE) — renaming or dropping a flat-row column — PARTIAL, 2/4

- MUST 1, the SQL places in one migration — COVERED (thin). Indexes on the column are not covered (the
  answer lists them as missing). Cause (a): `0006:7-16`.
- MUST 2, a missed SQL place fails only at run time, is caught in the trigger, and the board silently stops
  changing while the queue fills with `sync_failed` — MISSING. The answer describes only the static metadata
  check and a missed trigger comparison. Cause (a): `0002:93` (dynamic SQL), `0003:24-29`, `0004:37-46`.
- MUST 3, the read-service column constants and maps — COVERED.
- MUST 4, `changed_fields` names are matched as plain strings, so a name mismatch leaves boards stale with no
  error — MISSING. Only the second half (queries selecting a missing column fail and retry every second) is
  stated; the answer lists the first half as not documented. Cause (a):
  `svc/board/query-dependencies/query-dependencies.utils.ts:122-128`.
- NICE: 1/2.

## Q6 (CHANGE) — keys, `kind` and `impact` — FULL, 4/4

- MUST 1, keys are plain strings on both sides, matched by equality, no shared definition — COVERED.
- MUST 2, a mismatch fails nothing; changes are read but nothing is refetched — COVERED.
- MUST 3, meaning of `kind` and `impact`, unknown kind ignored — COVERED (thin). The answer points to the
  operations document for the values and does not list them (kind 0/1/2, impact 1/2/4, column default 3).
- MUST 4, both sides change together, rollout overlap — COVERED (thin). That rows in the old format stay in
  the log up to the retention and are still read is not stated. Cause (a).
- NICE: 1/3.

## Q7 (CHANGE) — a second instance of each service — FULL, 4/4

- MUST 1, migrations serialised by the advisory lock — COVERED.
- MUST 2, jobs use `FOR UPDATE SKIP LOCKED` — COVERED.
- MUST 3, read-service instances share nothing; cost per instance — COVERED.
- MUST 4, the watch-list mutation must use the same WebSocket — COVERED.
- NICE: 1/2.
- Note: the docs say two database-service pods are "not designed for; the owner decided on one pod"; the key
  says it is safe. No contradiction: the answer also says a second pod would not corrupt data.

## Q8 (CHANGE) — writers switching to REPEATABLE READ — PARTIAL, 3/4

- MUST 1, the sync refuses other levels (25001) — COVERED.
- MUST 2, caught in the trigger, write succeeds, queued as `sync_failed` — COVERED.
- MUST 3, every change now waits for the queue — COVERED.
- MUST 4, why the rule exists — MISSING in this answer. Not a documentation gap: the same doc section (`02`
  4.1) gave the full reason in the answer to Q10.
- NICE: 1/3.

## Q9 (CHANGE) — changing a board function's signature — FULL, 4/4

- MUST 1, verify looks for exact signatures; start-up exit — COVERED (thin: "queue state is not read when
  that check fails" is not stated; `db/verify/verify.ts:50-53`).
- MUST 2, `CREATE OR REPLACE` does not replace a different parameter list; drop the old one — COVERED.
- MUST 3, the job statement's contract — COVERED.
- MUST 4, ships as a new migration — COVERED.
- NICE: 0/2.

## Q10 (WHY) — the per-eagle lock before reading — FULL, 3/3

- MUST 1, two transactions each miss the other's change — COVERED.
- MUST 2, lock before reading, fresh snapshot under READ COMMITTED — COVERED.
- MUST 3, transaction-level advisory lock held to the end — COVERED.
- NICE: 1/3.

## Q11 (WHY) — keys of the old and new row — FULL, 2/2

- MUST 1, the board the eagle left must be told — COVERED.
- MUST 2, keys = new row's plus previous row's — COVERED (thin). Which keys a deleted eagle's row carries is
  listed as not documented. Cause (a): `0002:273-276`.
- NICE: 1/3.

## Q12 (WHY) — reading by transaction id — PARTIAL, 2/3

- MUST 1, sequence order differs from commit order — COVERED.
- MUST 2, the mechanism — COVERED.
- MUST 3, why that is complete — MISSING. The mechanism is described but not the argument that anything a
  poll could not see belongs to a transaction at or after that poll's oldest-open id. Cause (a):
  `change-log.queries.ts:5-13`, `fetch-change-log.ts:9-21`.
- NICE: 1/3.
- Note (not counted): answer item 6, "What it does not cost: memory growth. The remembered set holds only the
  rows of the last poll" (`04` 3.2). True as worded, but while one transaction stays open the last poll
  returns every row written since, so the set grows for as long as that transaction lives
  (`fetch-change-log.ts:20`). The doc sentence hides that.

## Q13 (WHY) — fetching once more — UNSAFE, 3/3

- MUST 1, a fetch reads one snapshot; the flag mechanics — COVERED (thin). The mechanics are documented; the
  reason ("it may have read before the change") is the answerer's inference.
- MUST 2, the running fetch is not cancelled; many changes cost one more fetch — COVERED (thin). Why it is
  not cancelled is not on record. Cause (c): a design reason.
- MUST 3, the preset case — COVERED.
- EXTRA-WRONG: answer item 7, "after any gap in polling every shared query fetches again". Doc cited: `10`
  2.1. False, see T2.
- NICE: 1/2.

## Q14 (WHY) — statement-level triggers — PARTIAL, 2/3

- MUST 1, one call sees all rows, one set-based sync — COVERED.
- MUST 2, makes the size decision possible — COVERED.
- MUST 3, comparing old and new sets ignores irrelevant updates — MISSING in this answer. Not a
  documentation gap: the answer to Q20 states it from `02` 5.1.
- NICE: 1/2.

## Q15 (WHY) — why a queue, why errors are caught — FULL, 3/3

- MUST 1, the three cases — COVERED.
- MUST 2, a board fault must not fail the source write — COVERED.
- MUST 3, the drain and its retries — COVERED (thin: the row-by-row redo is in the answer to Q20, not here).
- NICE: 1/3.

## Q16 (WHY) — no fetch without change polling — FULL, 3/3

- MUST 1, the gate — COVERED.
- MUST 2, the reason — COVERED.
- MUST 3, what ends the wait — COVERED.
- NICE: 2/3. The docs do not say that a failed fetch during the outage starts no timer
  (`shared-query.ts:117-123`); the answer flags it.

## Q17 (WHY) — the migration lock — FULL, 3/3

- MUST 1, 2, 3 — COVERED.
- NICE: 0/3.

## Q18 (BEHAVIOUR) — two minutes without the database — UNSAFE, 4/4

- MUST 1, polls fail, logged, retried every second — COVERED.
- MUST 2, `/readiness` 503, `/liveness` 200 — COVERED.
- MUST 3, subscriptions stay open and quiet — COVERED.
- MUST 4, recovery from the kept position, no reconnect — COVERED.
- EXTRA-WRONG: answer item 5, "`10` adds that after any gap in polling 'every shared query fetches again and
  every watched eagle is checked again'". Doc cited: `10` 2.1. False, see T2. The answerer noticed that this
  contradicts `04` 3.4 and could not tell which is true; `04` 3.4 is the correct one.
- NICE: 1/3.

## Q19 (BEHAVIOUR) — a client closes during the fetch — FULL, 3/3

- MUST 1, shared query, other listeners unaffected — COVERED.
- MUST 2, last listener disposes the query — COVERED.
- MUST 3, abort ends the physical connection — COVERED (thin: that the resulting failure is neither logged
  nor retried is not stated; `shared-query.ts:117-120`).
- NICE: 3/3.

## Q20 (BEHAVIOUR) — one statement changes 10,000 rows — FULL, 5/5

- MUST 1, trigger runs once, everything queued — COVERED.
- MUST 2, the drain in batches of 500 — COVERED.
- MUST 3, clients catch up batch by batch — COVERED.
- MUST 4, an eagle deleted meanwhile — COVERED (thin: that the queue row is removed normally is listed as
  not documented; `0004:8`).
- MUST 5, an eagle that cannot be synced — COVERED.
- NICE: 2/3.

## Q21 (BEHAVIOUR) — a source table is dropped and recreated — FULL, 3/3

- MUST 1, triggers are gone, nothing puts them back, board goes stale silently — COVERED.
- MUST 2, reported by the verify — COVERED (thin). Not stated: on a running process the jobs keep running;
  at the next start the failed check ends the process, which stops drain and cleanup for every reality. The
  answer lists the second as a conclusion the docs do not draw. Cause (a): `maintain-realities.ts:26-40`,
  `main.ts:51-53`, `verify.ts:77-88`.
- MUST 3, reinstall the triggers, then rebuild — COVERED. See T3 for "the only way".
- NICE: 1/3.

## Q22 (BEHAVIOUR) — a migration run fails in the middle — FULL, 3/3 (2 bullets KEY DOUBTFUL)

- MUST 1, each file in its own transaction, earlier files stay applied — KEY DOUBTFUL. See T1: one run is one
  transaction. The answer ("all pending migrations of one run are applied in a single transaction") is right.
- MUST 2, the build fails on purpose on a lock timeout or a row-count mismatch — COVERED (thin: the row-count
  check is not mentioned; `0005:59-63`).
- MUST 3, `run` mode: exit code 1, `/health` 503 throughout — COVERED.
- MUST 4, "triggers installed, flat table not built" is a real state — KEY DOUBTFUL. With one transaction for
  the run a first install cannot stop there. It can exist only when the earlier files were committed by an
  earlier run (an older release that shipped without `0005`).
- MUST 5, a killed run needs no manual cleanup — COVERED.
- NICE: 0/2.

## Q23 (WHERE) — a board shows outdated data — FULL, 5/5

- MUST 1, decide which half is wrong — COVERED.
- MUST 2, the database-side queries — COVERED (thin). `board.missing_and_leftover_rows()` is absent, and
  `count_stale_rows` is described as "only counts" without its cost of about a rebuild (`0004:68-69,122-128`).
- MUST 3, the change log for the eagle — COVERED.
- MUST 4, the read-service signals — COVERED (thin: `/readiness`, the failed-poll counter, the log line
  `Shared query fetch failed` and `eagles_bff_shared_query_fetches_total` are not named).
- MUST 5, repair with `CALL board.rebuild()` — COVERED (thin). Not stated: it must be a top-level call, in a
  READ COMMITTED session, and it logs what it fixed so open boards refresh (`0002:82-84,284-328`).
- NICE: 1/3.

## Q24 (WHERE) — the queue keeps growing — FULL, 4/4

- MUST 1, 2, 3, 4 — COVERED.
- NICE: 1/3.

## Q25 (WHERE) — readiness fails — PARTIAL, 4/5

- MUST 1, readiness is "the last poll succeeded and no shutdown" — COVERED.
- MUST 2, not ready from start until the first successful poll, and from shutdown — MISSING. The shutdown
  half is stated; the start half is listed as not documented. Cause (a): `database-change-monitor.ts:27,40-42`.
- MUST 3, the reason is in the log and the poll metrics — COVERED.
- MUST 4, likely causes — COVERED (thin: "the board schema is not installed yet" is listed as not
  documented; `change-log.queries.ts:8-13`).
- MUST 5, `/liveness` always ok — COVERED.
- NICE: 2/2.

---

# Summary

## 1. Table

| Q | Type | Grade | MUST covered / total |
|---|---|---|---|
| 1 | CHANGE | PARTIAL | 3/4 |
| 2 | CHANGE | FULL | 5/5 |
| 3 | CHANGE | UNSAFE | 2/4 |
| 4 | CHANGE | FULL | 5/5 |
| 5 | CHANGE | PARTIAL | 2/4 |
| 6 | CHANGE | FULL | 4/4 |
| 7 | CHANGE | FULL | 4/4 |
| 8 | CHANGE | PARTIAL | 3/4 |
| 9 | CHANGE | FULL | 4/4 |
| 10 | WHY | FULL | 3/3 |
| 11 | WHY | FULL | 2/2 |
| 12 | WHY | PARTIAL | 2/3 |
| 13 | WHY | UNSAFE | 3/3 |
| 14 | WHY | PARTIAL | 2/3 |
| 15 | WHY | FULL | 3/3 |
| 16 | WHY | FULL | 3/3 |
| 17 | WHY | FULL | 3/3 |
| 18 | BEHAVIOUR | UNSAFE | 4/4 |
| 19 | BEHAVIOUR | FULL | 3/3 |
| 20 | BEHAVIOUR | FULL | 5/5 |
| 21 | BEHAVIOUR | FULL | 3/3 |
| 22 | BEHAVIOUR | FULL | 3/3 (2 more KEY DOUBTFUL) |
| 23 | WHERE | FULL | 5/5 |
| 24 | WHERE | FULL | 4/4 |
| 25 | WHERE | PARTIAL | 4/5 |

## 2. Totals

- Grades: 16 FULL, 6 PARTIAL, 3 UNSAFE, 0 NOT ANSWERED.
- MUST bullets: 84 covered of 93 (95 in the key, 2 excluded as KEY DOUBTFUL). 7 missing, 2 wrong.
- By type: CHANGE 32/38, WHY 21/23, BEHAVIOUR 18/18 (20 in the key, 2 doubtful), WHERE 13/14.
- 21 of the 84 covered bullets are "thin": the main claim is there, a sub-fact is not.
- NICE bullets: 26 of 64.
- All three UNSAFE grades come from one paragraph of one document.

## 3. WRONG and EXTRA-WRONG — documentation errors to fix first

All four items trace to `docs/10-change-impact.md` section 2.1, the paragraph "How short can the retention
be?" (lines 52-57). See T2 for the code.

1. Q3 MUST 2, WRONG — "The retention is not needed for correctness of the boards" / "it never reads old rows
   to catch up". False: the cursor survives failed polls and the next poll reads everything since; a row
   deleted before a pod read it is a lost invalidation with no report.
2. Q3 MUST 3, WRONG — the only lower bound given is the replicator's longest transaction. The real bound also
   includes replica lag and the longest polling outage the service must survive.
3. Q13, EXTRA-WRONG — "after any gap in polling every shared query fetches again". False: only queries
   already marked out of date fetch when polling returns.
4. Q18, EXTRA-WRONG — the same sentence, quoted next to the correct one from `04` 3.4; the answerer could not
   tell which was true.

Flagged, not counted as wrong:

- `docs/09-operations.md` section 5 (line 223), "The only way to put back triggers that were lost" is a new
  migration. `board.install_source_triggers` can simply be called again (`0003:497-517`). Say whether the
  migration is a process rule or a technical limit.
- `docs/04-board-api-service.md` 3.2, "does not cost memory growth". The remembered set grows for as long as
  one transaction stays open on the database (`fetch-change-log.ts:20`).

## 4. Missing MUST facts, as the questions a developer would ask

### (a) The code already shows it — the docs can state it

Main claims that are missing:

1. Is the 250 ms counted from the start or the end of the previous poll, and can polls overlap? —
   `svc/database/change-log/database-change-monitor.ts:44-68`.
2. If I miss one SQL place when renaming a flat-row column, what happens at run time? (The migration
   succeeds, every sync fails, the trigger catches it, the queue fills with `sync_failed`, the board stops
   changing.) — `0002:93`, `0003:24-29`, `0004:37-46`.
3. What does the API service do when `changed_fields` holds a column name it does not know, or the old name?
   (No match, no refetch, stale board, no error.) — `svc/board/query-dependencies/query-dependencies.utils.ts:122-128`.
4. Why is re-reading from the previous poll's oldest open transaction guaranteed to miss nothing? —
   `svc/database/change-log/change-log.queries.ts:5-13`, `fetch-change-log.ts:9-21`.
5. What does `/readiness` answer between start and the first successful poll? (503.) —
   `database-change-monitor.ts:27,40-42`.
6. What is lost when a change-log row is deleted before a pod has read it, and does the service catch up from
   the log after a polling gap? (Currently documented wrongly.) — `database-change-monitor.ts:26,52-62,91`,
   `fetch-change-log.ts:9-21`, `svc/board/shared-queries/shared-query.ts:60-62,83-90`,
   `shared-query-registry.ts:55-59`.

Sub-facts of bullets counted as covered:

7. Does the entity version fetcher's retry use the same constant as the poll and the shared query? (Yes.) —
   `svc/eagles/entities/entity-version-fetcher.ts:51-56`, `svc/common/fetch-retry.constants.ts:1`.
8. Where does the setting `board.inline_limit` have to be in force? (In the session that writes the source
   table; the maintenance connection does not matter.) — `0003:4-7,14-23`.
9. Why must the retention not be below the longest writer transaction? (`changed_at` is the transaction's
   start time.) — `0001:62`, `0004:93`.
10. Which indexes name a flat-row column? — `0006:7-16`.
11. During a change of key text or numbers, are rows in the old format still read? (Yes, up to the
    retention.) — `change-log.queries.ts:8-13`, `0004:89-93`.
12. Which keys does the change row of a deleted eagle carry? (Those of the previous row.) — `0002:273-276`.
13. Does a fetch read one snapshot, so that a change during it may be absent from the result? —
    `svc/database/database-connection.utils.ts:19-23`, `shared-query.ts:99-115`.
14. After the last listener leaves and the fetch is aborted, is the failure logged or retried? (Neither.) —
    `shared-query.ts:117-120`.
15. Is a queue row removed when its eagle no longer exists, and can one eagle be queued more than once?
    (Yes and yes.) — `0004:2-9`, `0001:70-79`.
16. After triggers are lost, what happens when the database-service pod restarts? (The start-up verify fails
    and the process exits, so drain and cleanup stop for every reality; while it keeps running, the jobs
    continue.) — `db/maintain-realities.ts:26-40`, `db/main.ts:51-53`, `db/verify/verify.ts:77-88`.
17. Can the triggers be put back by calling `board.install_source_triggers` again? — `0003:497-517`.
18. For what reasons does the initial build fail on purpose? (Lock timeout, and flat rows not equal to
    eagles.) — `0005:5-23,59-63`.
19. Which query shows missing and leftover flat rows, and what does `count_stale_rows` cost? —
    `0004:68-87,122-128`.
20. How must `board.rebuild()` be called, and do open boards refresh afterwards? (Top-level `CALL`, READ
    COMMITTED; it logs each fixed row.) — `0002:82-84,284-328`.
21. Does a database with no `board` schema fail readiness the same way? (Yes, the poll reads
    `board.change_log`.) — `change-log.queries.ts:8-13`.
22. Is the queue state read when the "board objects installed" check fails? (No.) — `db/verify/verify.ts:50-53`.

Missing from one answer only, the docs already have it (no doc change needed):

- Q8 MUST 4, why the sync insists on READ COMMITTED — in `02` 4.1, used in the answer to Q10.
- Q14 MUST 3, triggers ignore updates that touch no board column — in `02` 5.1, used in the answer to Q20.

### (b) Only a test on a real database or service could prove it

No missing MUST fact falls here. Related open points the answers raised:

- When a new function parameter has a default, does the old one-argument call still resolve or become
  ambiguous? (Q9; the key itself says this is PostgreSQL behaviour not shown in the repository.)
- What does an inline limit of 2,000 cost the writer in time and held locks? (Q2)
- How many times is a watched board fetched while twenty drain batches land? (Q20)
- How large does the re-read get, and does the poll hit its 5 s timeout, while one transaction stays open?
  (Q12)

### (c) Only the owner or production could know

1. Why is a running fetch not cancelled and restarted when a change arrives? (Q13 MUST 2; the key's reason is
   the key author's own, the code holds no comment.)
2. How long is the replicator's longest transaction, how large is replica lag, and how long a polling outage
   must the service survive? These three numbers set the shortest safe retention. (Q3 MUST 3)
3. Under which role or database does the replicator connect, so that `board.inline_limit` can be set where it
   takes effect? (Q2 MUST 2)

## 5. KEY DOUBTFUL

1. Q22 MUST 1 — "Each migration file runs in its own transaction … the files before it stay applied and
   recorded." The code shows one transaction for the whole run: `db/migrate/migrate.ts:56` calls
   `migrate.latest` with default settings, and Knex 3.3.0 (`Migrator.js:80-98`) wraps all pending migrations
   in a single transaction when none opts out. The docs (`03` 4.4, `D001`, `D002`) are right.
2. Q22 MUST 4 — "The state 'tables, functions and triggers installed, flat table not built' is real." Not
   reachable by a failed first install, for the same reason. Reachable only if an earlier run committed the
   earlier files without `0005`.

Neither affects other questions: Q4, Q9, Q17 and Q21 rely only on "an applied file is not run again", which
holds.
