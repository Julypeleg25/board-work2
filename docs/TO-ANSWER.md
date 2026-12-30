# Questions the documents cannot answer yet

**This file is temporary. It is deleted when it is empty.**

Each entry is a question a developer will ask and the documents cannot answer today. The answers are to be
found when the service is built in the actual repo, against the real code, a real database and the owner.

## The rules

1. **An entry is closed only by a full answer.** Not a likely one, not a partial one, not "probably".
2. **There are two ways to get a full answer, and no third:**
   - **Test it.** Run or write a test that proves the answer. Put the test's name and its result beside the
     answer.
   - **Ask the owner.** Stop, put the exact question to them, and wait.

   Each entry says which of the two fits. If you think the other fits better, say so and ask.
3. **Do not guess.** Reading the code and reasoning to a conclusion is not a test. If the code alone settles
   the question beyond doubt, quote the lines; otherwise test or ask.
4. **The answer goes into the real document,** at the place the entry names, in that document's own words.
   Never answer inside this file: an answer must live in one place.
5. **Then delete the entry here.** When the last entry is gone, delete this file, and remove the lines in the
   other documents that point to it.
6. **An entry you could not close stays,** with one line added: what you tried, and what is still unknown.
   Report every such entry.

Questions that only production can answer (sizes, rates, timings under real load) are kept apart, in the
owner's file of open production questions. An entry here may point to it.

Where the entries came from: a test of the documents on 2026-12-29 (25 questions written from the code,
answered from the documents alone, and graded: 16 full, 6 partial, 3 unsafe), and the reasons the owner has
not yet confirmed.

## A. A test can prove it

### A1. Can one single eagle be recomputed by hand?

- **Today:** the only repair the documents give is `CALL board.rebuild()`, a full pass.
- **Missing:** whether calling the sync for one eagle (`board.sync_eagle_rows` with one id) from a session is
  safe and complete: the isolation level it needs, whether its change-log row reaches open boards, what a
  caller without the right role gets.
- **How:** test, on a disposable database: make one flat row wrong, run the call, check the row, the
  change-log row and the queue.
- **Goes to:** `09-operations.md` section 5.

### A2. Can lost triggers be put back by calling `board.install_source_triggers` by hand?

- **Today:** `09-operations.md` section 5 says it is possible in principle and untried.
- **Missing:** whether it works on a table that was dropped and created again, which lock it takes and for
  how long on a busy table, and whether the verify then passes without a restart.
- **How:** test: drop and create a source table, call the function, run the verify.
- **Goes to:** `09-operations.md` section 5 and `08-not-built.md` 1.1.

### A3. What happens to a write under a stricter isolation level?

- **Today:** `02-board-database.md` 4.1 says, from reading the SQL: the sync refuses, the trigger catches it,
  the eagles are queued as `sync_failed`, the drain syncs them. It also says no test covers this.
- **Missing:** proof. In particular that the writer's statement really succeeds, and that an error raised
  inside the caught block leaves the transaction usable.
- **How:** test: one write under `REPEATABLE READ`, then check the statement, the queue row and the flat row
  after a drain.
- **Goes to:** `02-board-database.md` 4.1, and remove "No test covers this path".

### A4. A function the database service calls gets a new parameter with a default. Does the old call still work?

- **Today:** `10-change-impact.md` section 1 covers a changed signature without a default.
- **Missing:** whether the old one-argument call resolves, fails as ambiguous, or silently calls the old
  function when both exist; and what a pod of the old version does during the rollout.
- **How:** test, on a disposable database.
- **Goes to:** `10-change-impact.md` section 1, and the skill `change-board-sql` step 3.

### A5. After a failed first install, what is left in the database?

- **Today:** `03-eagles-db.md` 4.4 says a run is one transaction, so a failure leaves no migration applied.
- **Missing:** whether the schema and the history tables created by the bootstrap survive the failure, and
  what the next start does with them.
- **How:** test: make the initial build fail (hold a lock on a source table), then inspect the database and
  start again.
- **Goes to:** `03-eagles-db.md` section 4.

### A6. What does a larger inline limit cost the writer?

- **Today:** `10-change-impact.md` 2.1 says: a longer statement, more locks held.
- **Missing:** numbers. How long one statement of 200, 2,000 and 10,000 eagles takes with the sync inline,
  against queued.
- **How:** test, with data of production size. If only production has that size, move this entry to the open
  production questions.
- **Goes to:** `10-change-impact.md` 2.1.

### A7. How many times is an open board fetched while a large statement drains?

- **Today:** `04-board-api-service.md` 5.2 says a query fetches once more after a fetch during which it was
  marked out of date.
- **Missing:** what that means for a statement of 10,000 eagles drained in twenty chunks: how many fetches
  one watched board runs, and for how long.
- **How:** test, with the load test or an integration test that counts fetches.
- **Goes to:** `04-board-api-service.md` section 9.

### A8. How large does a poll get while one transaction stays open?

- **Today:** `04-board-api-service.md` 3.2 says every poll reads all rows since the oldest open transaction
  began.
- **Missing:** at what size the poll reaches its 5 second timeout, and what the service does then (every
  poll fails, the pod is not ready, no board is updated).
- **How:** test: hold a transaction open on the primary, write changes, watch the poll duration.
- **Goes to:** `04-board-api-service.md` 3.2 and `09-operations.md` section 6.

### A9. Do the skills for the database work when followed?

- **Today:** two of the five skills were followed end to end by an agent (`add-board-filter`,
  `add-graphql-operation`). `add-flat-row-column`, `change-board-sql` and `add-group-or-sort-option` were
  checked by reading only.
- **Missing:** a run of each, with the integration tests.
- **How:** test: follow each skill on a made-up change, on a disposable database.
- **Goes to:** the skills themselves, wherever the run shows a wrong or missing step.

### A10. Were the integration tests ever run against this code?

- **Today:** every statement in these documents about what the database does was taken from reading the SQL.
  No integration test was run while they were written.
- **How:** test: run them once on the disposable database. Each failure is either a defect or a wrong
  sentence in a document.
- **Goes to:** wherever a failure points.

### A11. How are lost triggers put back with the migrations as they are?

- **Today:** `09-operations.md` section 5 and `08-not-built.md` 1.1 say that no way is written down or tried.
  The kit's guide (`migrations-opencode/board-kit/repo-docs/06-problems.md`) says: undo and apply
  `board_source_triggers` again, then `CALL board.rebuild()`.
- **Missing:** whether that works when the triggers are already gone. Read as text, the `down.sql` of
  `1796256000010_board_source_triggers` drops each of the 57 triggers by name, without `IF EXISTS`. Also
  missing: how it is done with the database service, through `sql/migrations.json` and two deploys, or
  through Knex's command line while the service runs.
- **How:** test, on a disposable database: drop and create a source table, try each way, then check the
  trigger count (`09-operations.md` section 4, step 2) and run a rebuild. Then ask the owner which way is the
  procedure.
- **Goes to:** `09-operations.md` section 5 and `08-not-built.md` 1.1.

## B. Only the owner can answer

### B1. How short may the change-log retention be?

- **Today:** `10-change-impact.md` 2.1 says it must be longer than the sum of three times, and names them.
  The owner set it to three hours "for now" on 2026-12-29 and made it a setting. That is a value, not yet an
  answer: this entry stays open until the three numbers are known.
- **Missing:** two numbers: the delay of the replica, and the longest transaction the replicator holds open.
  The third, the longest polling gap a pod bridges from the log, is now bounded by the code at about 10
  seconds (`04-board-api-service.md` 3.4).
- **How:** ask the owner. If they answer "production must be measured", move it to the open production
  questions.
- **Goes to:** `10-change-impact.md` 2.1.

### B2. Under which role and database does the replicator connect?

- **Parked by the owner on 2026-12-29** with the rest of the database side. Still to be asked.
- **Why it matters:** the setting `board.inline_limit` takes effect only in the writer's session.
- **Ask also:** whether the role is the replicator's own, whether it is the same in every reality, and who may
  run `ALTER ROLE` or `ALTER DATABASE` there.
- **Goes to:** `10-change-impact.md` 2.1 and `09-operations.md`.

### B4. How is a new source table brought into the board, end to end?

- **Today:** there is no recipe. `add-flat-row-column` stops when the table has no trigger, and
  `change-board-sql` covers only the trigger.
- **Missing:** the owner's decision on the steps and their order, including the join in the sync, the
  initial build's locks, and how existing rows get the value.
- **How:** ask the owner; then write the skill, then test it (A9).
- **Goes to:** a new skill, and `10-change-impact.md` section 4.

### B5. How is a flat-row column renamed or dropped?

- **Today:** `10-change-impact.md` section 4 lists the places and what happens when one is missed. There is
  no procedure and no order of deployment between the two services.
- **How:** ask the owner; then write it into the skill `add-flat-row-column` or a new one.

### B6. How do existing rows get the value of a new flat-row column?

- **Today:** `08-not-built.md` 1.2. The skill `add-flat-row-column` stops and asks at this point.
- **Goes to:** the skill, step 0.5, and `08-not-built.md` 1.2.

### B7. The reasons not yet confirmed

Each of these places has the mark **Reason to confirm with the owner**, followed by the writer's reading. The
reading is a guess. Ask the owner each one; write the confirmed reason in place of the guess and remove the
mark.

| Where | The choice whose reason is not confirmed |
|---|---|
| `02-board-database.md` section 7 | The drain logs a detail-data change for every eagle it syncs. |
| `03-eagles-db.md` section 4 | The realities are migrated one after another. |
| `03-eagles-db.md` section 5 | The verify reports and never repairs. |
| `03-eagles-db.md` section 5 | The verify runs every minute. |
| `03-eagles-db.md` section 6 | The cleanup runs every hour. |
| `03-eagles-db.md` section 7 | One pod, not several with a leader. |
| `decisions/001-...` | One mechanism for migrations; no down files; SQL files and not JavaScript files. |
| `decisions/002-...` | The initial build as a locked migration, not a background job. |
| `06-conventions.md` 3.5 | Whether the no-comments rule applies to the database service, where seven files hold comments. |

### B8. "It matches the original": what was the original protecting?

Three choices are explained only as copies of the original service. A developer who wants to change one
cannot tell from that whether it is safe.

| Where | The choice |
|---|---|
| `05-packages.md` 3.2 | The list of filters that activate `isTimeCritical`. |
| `decisions/003-...` | `characterType` is required, and no SQL reads it. |

- **Owner, 2026-12-29, for both:** it is in the original; whether it is required must be made sure of. So the
  reason is not known, and neither may be removed or kept on a guess.
- **How:** in the actual repo, find what the original does with it: every place that reads the value, and
  what a user sees when it is absent. Quote the code. If nothing reads it, say so and ask the owner whether to
  remove it; do not remove it yourself.
- The board result's shape was the third choice here. It is answered: only the client depends on it
  (`05-packages.md` 2.5).

### B9. Who notices that the triggers are lost?

- **Today:** `09-operations.md` 2.2 and `08-not-built.md` 1.1 say that nothing reports it: the database
  service checks nothing after its start, its readiness stays 200 and no metric changes. A person has to run
  the query of `09-operations.md` section 4, step 2.
- **Missing:** the owner's decision: whether that is accepted, or something is to run the query and report its
  result (the database service, or an alert in production), and how soon after the monthly replacement.
- **How:** ask the owner.
- **Goes to:** `08-not-built.md` 1.1, and `09-operations.md` 2.2 and section 6.

## C. Only the actual repo can answer

The lines marked **To fill in the actual repo** in the other documents are entries of this kind. They are
listed, with what each needs, in `AGENT-bring-docs-into-the-actual-repo.md` section 5.1, and are not repeated
here. The same two ways apply: read the real code and quote it, or ask the owner.
