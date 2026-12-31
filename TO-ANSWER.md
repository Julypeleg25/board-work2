# Questions to answer in the actual repo

**This file is temporary. It is not one of the documents, and it is deleted when it is empty.**

Each entry is one question a developer will ask. It says what the answer is needed for, how to find it, and
which document it goes into. The answers come from the real code, a real database and the owner.

## The rules

1. **An entry is closed only by a full answer.** Not a likely one, not a partial one, not "probably".
2. **Find the answer in the way the entry names:**
   - **Test it.** Run or write a test that proves the answer. A test that touches a database runs only on a
     disposable database that the owner named for it.
   - **Ask the owner.** Stop, put the exact question to them, and wait.

   If you think the other way fits better, say so and ask.
3. **Do not guess.** Reading the code and reasoning to a conclusion is not a test. If the code alone settles
   the question beyond doubt, quote the lines in your report; otherwise test or ask.
4. **The answer goes into the document the entry names,** as a plain fact, in that document's own words. The
   document does not say how the answer was found, when, or by whom. That goes into your report.
5. **Then delete the entry here.** When the last entry is gone, delete this file.
6. **An entry you could not close stays,** with one line added: what you tried, and what is still unknown.
   Report every such entry.

Questions that only production can answer are kept apart, in the owner's file of open production questions.

## A. Answered by a test

### A1. When a function gets a new parameter with a default, does the old call still work?

- **Needed for:** changing a function that the database service calls, while the old version of the service may
  still run. Two cases: the migration drops the old function and creates the new one, and the migration only
  creates the new one, so that both exist. Does a call with the old arguments find a function in each case,
  which one, or does it fail?
- **How:** test, on a disposable database: create both cases for a function such as
  `board.sync_queued_eagles(integer)`, and make the call that `createBoardJobs` makes.
- **Goes to:** `docs/08-change-impact-reference.md` section 1, the row "Functions the database service calls";
  `packages/board-db/docs/10-board-sql-migration-procedures.md` 5.1; and the skill `change-board-sql`, step 2,
  "A function or procedure".

### A2. How much longer does a source write take when it syncs more eagles itself?

- **Needed for:** choosing the inline limit, which is 200 (`board.inline_limit()`). A larger limit makes the
  writer's statement longer and queues fewer eagles.
- **How:** test, on a disposable database with data of production size. Time one statement of 200, of 2,000 and
  of 10,000 eagles, each synced inside the statement and each queued. The setting `board.inline_limit` of the
  writing session chooses between the two; 0 queues everything. `EXPLAIN (ANALYZE)` shows the trigger's
  share. If only production has data of that size, ask the owner to move the question to the open
  production questions.
- **Goes to:** `docs/08-change-impact-reference.md` 2.1, the row of the inline limit: what the result means for
  the choice. That document holds no timings, so the measured times go into your report.

### A3. How many times is an open board fetched while a large statement drains?

- **Needed for:** knowing the load of a large source change. A statement of 10,000 eagles is drained in at
  least twenty runs of 500, each run commits by itself, and an open board that is affected can be fetched
  again after each. How many fetches does one watched board run, and how many results does its client get?
- **How:** test, with the scenario `large-statement` of the performance suite on 200,000 generated eagles,
  `BULK_EAGLES=10000` and the database service running. `bulk_updates` counts the client's results, and
  `eagles_bff_shared_query_fetches_total` counts the fetches.
- **Goes to:** `docs/04-api-service-shared-live-queries.md` section 9.

### A4. How many change-log rows can one poll read before it times out?

- **Needed for:** judging a long transaction on the primary. While one stays open, every poll reads all the
  rows written since it began, and a poll statement is cancelled after 5 seconds
  (`CHANGE_MONITOR_STATEMENT_TIMEOUT_MS`). At what number of rows is that reached?
- **How:** test, on a disposable database: keep a transaction that has written something open on the primary,
  write changes in other sessions, and watch `eagles_bff_database_change_poll_duration_seconds` against the
  number of rows.
- **Goes to:** `docs/04-api-service-shared-live-queries.md` 3.2, and `docs/07-monitoring-and-repair.md` section 4,
  step 6.

### A5. Does each skill that touches the SQL lead to a complete change when it is followed?

- **Needed for:** trusting the skills. An agent follows them without questioning a step.
- **How:** test, after the skills are translated and verified. Follow `add-flat-row-column`,
  `add-eagle-detail-field`, `add-group-or-sort-option` and `change-board-sql` step by step, each on a made-up
  change, on a disposable database, with the integration tests. Discard the change afterwards.
- **Goes to:** the skill itself, wherever the run shows a wrong or missing step.

## B. Answered by the owner

### B1. How long can the replica lag, and how long does the replicator keep a transaction open?

- **Needed for:** knowing how short the change-log retention may be. It must be longer than the sum of three
  times (`docs/08-change-impact-reference.md` 2.1). The code bounds the first, the longest gap in polling that
  a pod bridges, at about 10 seconds. The other two are the largest delay of the replica and the longest
  transaction of the replicator.
- **How:** ask the owner for the two numbers. If the answer is that production must be measured, ask them to
  move the question to the open production questions.
- **Goes to:** `docs/08-change-impact-reference.md` 2.1, under "How short can the retention be?".

### B2. Under which role, and to which database, does the replicator connect?

- **Needed for:** changing the inline limit. The setting `board.inline_limit` is read in the writer's session,
  so it must be set for the replicator's role or for its database.
- **Ask also:** whether the role is the replicator's own, whether it is the same in every reality, and who may
  run `ALTER ROLE` or `ALTER DATABASE` there.
- **How:** ask the owner.
- **Goes to:** `docs/08-change-impact-reference.md` 2.1, note 1.

### B3. How is a new source table joined into the flat row?

- **Needed for:** a complete procedure for a board that uses a value of a table the Board does not read. The
  steps of the migration are in `packages/board-db/docs/10-board-sql-migration-procedures.md` 5.3. Its 5.8 says
  to agree the join in `board.write_eagle_rows` with the owner.
- **How:** ask the owner which rules the join must follow: how the table may be linked to the eagle, and what
  happens when several of its rows belong to one eagle.
- **Goes to:** `packages/board-db/docs/10-board-sql-migration-procedures.md` 5.8, and
  `docs/08-change-impact-reference.md` section 4, the row "A trigger on a new source table".

### B4. Why does the drain log a detail-data change for every eagle it syncs?

- **Needed for:** knowing whether it may be removed. `board.sync_queue_rows` writes this change-log row also
  for an eagle whose flat row did not change, and each one makes the API service read the eagle's version again
  when a client watches it.
- **How:** ask the owner for the reason.
- **Goes to:** `docs/02-flat-table-sync-and-triggers.md` section 7, beside the sentence that states it.

### B5. What do two choices of the original service protect?

- **Needed for:** knowing whether each may be changed. Both are copied from the original service.

  | Where | The choice |
  |---|---|
  | `docs/05-query-models-and-normalization.md` 3.2 | The fixed list of filters that activate `isTimeCritical`. |
  | `docs/01-architecture-overview.md` section 4 | `characterType` is required on seven operations, and no SQL reads it. |

- **How:** find in the original every place that reads the value, and what a user sees when it is absent. For
  `characterType`, look outside the SQL too, such as in authorization and request headers. Quote the code in
  your report, and ask the owner for the reason. Do not remove or change either one yourself. The comparison
  itself is in `AGENT-bring-docs-into-the-actual-repo.md` 4.3, points 1 and 2.
- **Goes to:** the two places in the table.

## C. Facts of the actual repo

What the documents need to say about the actual repo, such as its environments, its dashboards and its real
client, is listed in `AGENT-bring-docs-into-the-actual-repo.md` section 5. It is not repeated here.
