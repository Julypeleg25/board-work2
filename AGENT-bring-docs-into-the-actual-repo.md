# For the agent: bring the docs and skills into the actual repo

You are working in the **actual repo**. The documents and skills you received were written in a **stand-in
repo**: the same code, with different names. Your job is to make them true for the actual repo, and to report
everything that did not fit.

You are done when a team member can read the docs here and find every name, file and number they mention in
the code in front of them.

## 1. The rules

These come before everything else in this file.

1. **Do not guess.** When something is not known from this file, the names file or the code, **STOP** and ask
   the owner. A guess that reads well is worse than an open question in your report.
2. **The actual repo is right.** When a document and the code disagree, the code wins. You correct the
   document or you report; you never change code, a name, a file or a test to make it fit a document.
3. **Nothing silent.** Everything you changed, skipped, could not check or were unsure about goes into the
   report of section 10. "I assumed" is a report line, not a decision.
4. **You change documents and skills only.** Not source code, not tests, not migrations, not configuration.
   The exceptions are named where they apply and there are no others:
   - a test that an entry of `TO-ANSWER.md` asks for (section 6);
   - the files of the performance suite (section 7);
   - the constants at the top of the skills' check scripts, one line of `package.json`, and a scratch migration
     that you delete straight after its check (section 8.2).
5. **Do not commit or push** unless the owner asks.
6. **Do not connect to any database, and do not run integration tests,** unless the owner asks. Sections 3,
   4 and 5 can be done by reading files, and section 8 with the commands it names. Sections 6 and 7 need a
   database, and each says to wait for the owner to name it.
7. **The documents and skills must read as complete.** Every sentence you write into them states what is true,
   or tells the reader what to do. This holds for new text, for corrections and for the answers of section 6.
   - Never write: "not built", "not done yet", "not tested", "tested in ...", "was tested", "not run", "not
     measured", "needs check", "to be decided", "nothing checks this", "no test covers", "known limit", "known
     gap", "for now", "today only", "possible later change", a TODO, a line left to be filled, or the
     description of a defect.
   - Never write a date, a name or a note that says who decided something.
   - Where such a sentence would hold something the reader needs, write it as an instruction or a plain fact:
     "cover the column with an integration test", not "no test covers the column".
   - What you do not know goes into the report, not into a document.

## 2. What you received

| Files | What they are |
|---|---|
| `docs/01-architecture-overview.md` to `docs/05-query-models-and-normalization.md` | The design documents: the parts, and why each is built as it is. |
| `docs/06-local-build-run-and-test.md` | How to build, run and test. Section 5 of this file lists what only the actual repo knows about it. |
| `docs/07-monitoring-and-repair.md` | What to watch and where to look when a board is wrong. Check every metric name, log text and SQL query. Section 5 of this file lists what only the actual repo knows about it. |
| `docs/08-change-impact-reference.md` | What happens when a thing is changed. Every row names a constant, a file or a function: check each one, and check each stated effect against the actual code. Its section 6 lists the names that other systems read, such as metrics and endpoints: check each against what the actual repo serves. |
| `docs/09-latency-stages-and-measurement.md` | The stages of opening a board and of a change reaching it, with the limit and the measurement of each. Check every constant, setting and metric name; in production the metric names may be mapped. Its section 5 says how to measure the stages that are outside the metrics: check each against the metrics of the actual repo. |
| `docs/decisions/001-...` to `011-...` | Eleven decision records. Check every name, number and setting each one states. |
| `packages/board-db/docs/10-board-sql-migration-procedures.md` | Every way the Board's SQL is changed. Called "the SQL procedures" below. Check each migration name, count, error message and command. |
| `packages/sql-migrations/README.md` | How another service uses the migrations package. Translate and verify it like the others. |
| `performance/` | The performance suite: a data generator, a writer, seven k6 scenarios and a runner. It keeps its location. Its `README.md` is a document like the others: translate and verify it. Then section 7. |
| `.opencode/skills/add-board-filter` | Skill, with `scripts/check-board-filters.mjs`. |
| `.opencode/skills/add-group-or-sort-option` | Skill, with `scripts/check-api-enums.mjs`. |
| `.opencode/skills/add-graphql-operation` | Skill, with `scripts/check-graphql-operations.mjs`. |
| `.opencode/skills/add-flat-row-column` | Skill. |
| `.opencode/skills/add-eagle-detail-field` | Skill. |
| `.opencode/skills/change-board-sql` | Skill. |
| `TO-ANSWER.md` | A list of questions to answer (section 6). It is a work list, not a document: it does not stay in the actual repo. |

**What does not travel:** the packages `packages/client` and `packages/web`, with the `README.md` of each. They
are the reference client. In the actual repo the client is only in `apps/client`.

**Before you start, you need two things from the owner. STOP if either is missing.**

- **The names file:** the file in the actual repo that maps each stand-in name to its real name. Ask for its
  path. Do not build one yourself from what looks alike.
- **Confirmation that the code these documents describe is in the actual repo.** Ask which commit or branch
  holds it. If a part is not there, do not verify that part's document; say so in the report.

## 3. Translate

### 3.1 What gets translated

Every stand-in name becomes its real name, in **all** of these places:

- **Names in backticks:** identifiers, table and column names, file and folder paths, package names, commands,
  environment variables.
- **Plain words of the domain in the running text.** The documents say things like "one row for each eagle".
  The animal words, the word for the product and the names of the realities are stand-ins too. Section 6 of
  `docs/01-architecture-overview.md`, "Words used in these documents", lists the main ones; the names file is
  the authority.
- **The diagrams.** Each of `docs/01` to `docs/04` has a Mermaid diagram. Its node labels hold class and table
  names. Translate them, and check that the diagram still parses: every node id unchanged, only the label
  text. `docs/09` section 1 and section 1 of the SQL procedures have diagrams drawn in plain text: translate
  their names and keep the columns aligned.
- **The code examples** in SQL, JSON, TypeScript and shell commands.
- **The skills:** the `name` and `description` at the top of each `SKILL.md` (the description is what makes
  the model choose the skill), every step, and every table.
- **File names and folder names** of the documents and skills themselves, where they hold a stand-in word.
  When you rename one, fix every link to it. The `name` in a `SKILL.md` stays equal to its folder's name.

### 3.2 How

- Translate with the names file only. **A stand-in name that is not in the names file is not translated.**
  Leave it, and list it in the report. Do not translate it by analogy with a similar name.
- A real name that the names file gives, and that you cannot find in the code, is a mismatch: section 4.2.
- Keep the form: a name in backticks stays in backticks; a path stays a path from the repository root.
- Do not rewrite sentences while translating. Change the names and nothing else. If a sentence stops being
  true or readable with the real names, that is a finding for section 4, not a reason to rephrase.

## 4. Verify every statement against the code

Translation makes the names right. It does not make the statements true. Go through each document and each
skill from the first line to the last. For **every statement of fact**, find it in the code.

### 4.1 What counts as a statement of fact

| Kind | Example | How to check |
|---|---|---|
| A thing exists | a file, a function, a class, a table, a column, a constant | Open it. |
| A number | 57 triggers, 250 ms, a limit of 200, 500 at a time, 2 connections, 3 hours | Find the constant or the SQL that holds it. For a count, count. |
| A list | the filters, the group and sort options, the operations, the source tables, the jobs of the database service | Compare item by item, both ways. |
| An order | the start order of the database service, the steps of the migration runner, the three steps of a trigger | Read the code in that order. |
| A dependency | "this folder does not import that one", "only this function writes the table" | Search for a counter-example. |
| What a command does | `npm run typecheck` also runs the metadata check | Read `package.json`. |
| A text that is shown | a log line, an error message, a close code | Find the text in the code. |
| A reference | "section 4.6 of the database service document" | Open it, and check that the section says what the reference claims. |

### 4.2 When the document and the code disagree

- **A plain fact differs** (a name, a path, a number, an item of a list): correct the document to match the
  code, and list the correction in the report with the old and the new value.
- **The design differs** (a step is missing, a mechanism works another way, a part does not exist): **STOP.**
  Do not rewrite the section. Report what the document says, what the code does, and where. The owner
  decides.
- **You cannot tell** which of the two it is: treat it as a design difference.

### 4.3 Six checks that need the actual repo

Each one is required.

1. **The time-critical filter's list.** The list of filters that activate `isTimeCritical`
   (`isTimeCriticalFilterActive`, `docs/05-query-models-and-normalization.md` 3.2) copies the original service.
   The documents do not name the original. Find the original's gate and compare the list item by item. Report
   every difference. Do not change the code.
2. **`characterType`.** The original takes it on every request that the seven operations of
   `docs/01-architecture-overview.md` section 4 replace, and never reads it in SQL. The documents do not name
   the original. Confirm both against the original. The owner expects to remove the field here unless it is
   really required: report anything that reads it. It has no default and is not derived from anything.
   This service differs from the original on purpose in four places; report any other difference:

   | Operation | Original | Here |
   |---|---|---|
   | `eaglesByIds` | `characterType` and the ids sit in one request object | Two separate arguments |
   | `entityVersionChanges` | The id list is given when the subscription is opened; there is no mutation | The stream is opened with `characterType` only; `updateEntityVersionSubscriptions` adds and removes ids |
   | Board, count, filter options | One operation returns all three; there is no nested `selection` | Three operations, each with a `selection` |
   | `searchEagleIds` | `%` and `_` in the text are wildcards | They are ordinary characters |

3. **How subscriptions are served.** `docs/04-api-service-shared-live-queries.md` section 7.2 says the service
   has no WebSocket server of its own: the GraphQL module serves subscriptions, and the service adds three
   hooks (`graphql-websocket.options.ts`). An earlier version had its own server class. Confirm which of the
   two the actual repo has. If it has its own class, sections 7.2, 7.3, 7.4 and 7.10 do not describe it, and
   neither does the closing of sockets in 3.4: **STOP** and report; do not rewrite them yourself.
4. **The logger and the metrics.** In the actual repo they are the organisation's own services. Wherever a
   document names the stand-in logger or a metric name, check what the code here really uses.
5. **The metadata check.** `tools/sql/verify-board-query-metadata.mjs` must be the version that reads every
   migration file in order, not the files `0001` to `0003` by name. The skill `add-flat-row-column` depends
   on it. If the actual repo has the older version, **STOP** and report.
6. **The trigger count.** Count the rows of `board.expected_source_triggers()` in the migration
   `board_source_index_and_trigger_lists` of the actual repo, three triggers each. Compare with the number in
   the test `board-migrations.integration.spec.ts`, and with the numbers in
   `docs/02-flat-table-sync-and-triggers.md` 5.1, `docs/08-change-impact-reference.md` sections 1 and 4,
   section 11 of the SQL procedures, and the skill `change-board-sql`. Only the test reads the count; the
   services do not.

## 5. What only the actual repo knows

The documents describe the code. This table lists what must be added or corrected with facts of the actual
repo. For each row: write what is true here, from the code, in the style of the document around it. If you
cannot find it in the code, **STOP** and ask the owner; where there is no answer, the document stays silent
about it and your report names the row.

| Where | What to add or correct |
|---|---|
| `docs/01-architecture-overview.md` section 2, the table of parts | The row for `packages/client` and `packages/web` describes the reference client. In the actual repo the client is only in `apps/client`: correct the row to name it, and report if that folder is not there. |
| Other passages about those two packages | They are in `docs/01` section 8, `docs/05` section 1, `docs/06` sections 3 and 6.1, `docs/07` 6.5, `docs/08` section 7, decision 007, the SQL procedures 5.6, `performance/README.md` section 6, and all the skills except `add-flat-row-column`. Verify each statement against the real client. A step of a skill that has no counterpart there is a design difference (4.2). |
| `docs/01-architecture-overview.md` section 4 and `docs/04-api-service-shared-live-queries.md` 7.8, `searchEagleIds` | Both say that `convertToHebrewKeyboard` converts the text before matching. In the stand-in that function returns the text unchanged, and 7.8 says so. Write what the real one does. |
| `docs/03-board-db-migrations-and-jobs.md` 4.1 and the SQL procedures, section 3 | Both give two ways to change the SQL, and the choice depends on whether a database outside the tests has applied the migrations. The code cannot show it. **STOP** and ask the owner which case holds here, and write the answer in both places. The skills `change-board-sql` and `add-flat-row-column` depend on the same answer (their step 0). |
| `docs/03-board-db-migrations-and-jobs.md` section 6 | The services that replace the Nest `Logger` and `prom-client`, and where the replacement is made. |
| `docs/06-local-build-run-and-test.md` section 4 | Which database a developer points the API service at. |
| `docs/06-local-build-run-and-test.md` 6.2 | How a developer gets a disposable database, and whether the integration tests run in the build pipeline. **These tests drop whole schemas; do not run them to find out.** |
| `docs/06-local-build-run-and-test.md` 6.3 | Where the performance suite runs and what result counts as a pass. |
| `docs/07-monitoring-and-repair.md` | Section 1: the number of API service pods, and how clients are spread over them. Section 3: where the logs of both services are read, whether the metric names are mapped, the dashboards, and the alert rules with their thresholds. Section 5: who may run its actions on a production primary. 6.1: who is called when a reality's triggers are lost. 6.5: how the real client retries after close code 1013, and whether it reconnects by itself. Take the client's behaviour from its code. **STOP** and ask the owner for the rest; do not infer it from configuration files. |
| `docs/09-latency-stages-and-measurement.md`, stage B10 | The real client's own measurements, if it has any. |
| `performance/README.md` | The environment the suite runs in: its database, how its data is produced, whether it has a replica. The shape of the real data: how many wolves there are and how many eagles one holds, and the same for elephants. The generator's 50 eagles to a wolf and 5 to an elephant are guesses, and the time of every sync depends on them. The baselines, from runs in that environment. Whether a short run belongs in the build pipeline, and which scenario. |

## 6. The questions of `TO-ANSWER.md`

This file lists questions whose answers belong in the documents. Work through it after the verification of
section 4. Its entry A5, on the skills, comes after section 8.

- Read its rules first. They are binding: **a full answer or none.**
- For each entry, do what it names: **test it, or ask the owner.** If you cannot run the test (no disposable
  database, no permission), **STOP** and ask the owner; do not write the answer you expect.
- A test that touches a database runs only on a database the owner named for it. Never choose one yourself.
- Write each full answer into the document the entry names, as a plain fact (rule 7), then delete the entry.
  How you found the answer goes into the report.
- If a full answer contradicts a sentence in a document, the document is wrong: correct it and list it in
  the report.
- An entry you could not close stays in the file, with what you tried. When the file is empty, delete it. If
  entries are left, give the file back to the owner with the report; do not put it under `docs/`.

## 7. The performance suite: `performance/`

1. **Translate** every name in its SQL, its writer, its board catalog (`k6/lib/boards.js`) and its operations
   (`k6/lib/documents.js`) with the names file. A name with no entry: **STOP** and ask.
2. **Make the operations equal to what the real client sends.** Find them in the real client's code. A
   scenario that asks for other fields measures another workload.
3. **Do not run the generator or the writer until the owner has named the database for it.** Both write to
   source tables. The writer refuses a database without the marker comment; never add that comment to a
   database yourself.
4. **Ask the owner for the real shape of the data** (section 5 of this file) before generating: the results
   depend on the generator's proportions.
5. **Run every scenario once** in the environment the owner names, and report each result file. Save no
   baseline unless the owner says the run is good enough to be one.
6. **Write into its README** what section 5 of this file lists for it.

## 8. The skills

A skill is followed step by step by an agent that will not question it. A wrong path in a skill is worse than
a wrong path in a document.

### 8.1 Translate and verify, as sections 3 and 4

Every file a step names must exist. Every "copy from" example (`hasPartner`, `fang`, `HORNET`, `bankEagleIds`
and so on) must exist under its real name and still be an example of what the step says it is. An example
that does not exist here: **STOP** and report; do not pick another one yourself.

### 8.2 The check scripts

Each script has, near its top, the paths and names it looks for. These are the one piece of code you change.

1. Translate the constants: file paths, and the names the script searches for (schema names, function names,
   section markers such as `export const boardFiltersSchema = z.object({`).
   The three scripts of the skills are also run by `npm run typecheck`, through the script `check:api-lists` in
   `package.json`. If you move or rename a skill folder, that script's paths must follow; this is the one
   edit to `package.json` you may make.
2. **Run each script on the actual repo. It must pass.** A failure is either a constant you translated wrongly
   or a real difference in the repo. Find out which. A real difference is a finding: report it, do not edit
   the script to hide it.
3. **Prove each script can fail.** Copy the files it reads into a scratch folder outside the repository, with
   the same paths below it, plant each mistake there, and run the script with that folder as its argument
   (`node <script> <scratch folder>`). Confirm that it names the mistake. Do not plant a mistake in the
   working copy itself; the one exception is the last script, as said below the table.

| Script | Plant | It must report |
|---|---|---|
| `check-board-filters.mjs` | A filter in the schema only | Missing in each of the six other places |
| | A filter's SQL condition removed | No SQL condition reads it |
| `check-api-enums.mjs` | A value in the models only; a value in the API schema only | Each, with its side |
| `check-graphql-operations.mjs` | A schema field with no resolver; a resolver renamed; a resolver class taken out of the module | Each |
| `tools/sql/verify-board-query-metadata.mjs` | A scratch migration that adds a column to the flat table only | The column is unexpected |
| | A scratch migration that defines `board.changed_fields` again without one comparison | That column is missing |

The last script takes no folder. It reads the migrations of the repository it is in, and the built API service:
run `npm run build:service` first. So its scratch migration has to sit in the real migrations folder while
`npm run check:query-metadata` runs, in a folder whose number is higher than every other. Plant one at a time.
Delete it straight after, and confirm with `git status` that nothing is left.

### 8.3 What you do not do with a skill

Do not carry out a skill for real to "test" it: no new filter, column, option, operation or migration is
added by this work. The one exception is entry A5 of `TO-ANSWER.md`, which asks for skills to be followed on
a made-up change: only on a disposable database the owner named, and the made-up change is discarded
afterwards, not kept.

## 9. Commands

Run these from the repository root after sections 3 to 8, in this order. All must pass. If one fails and it
also fails on the untouched branch, it is not yours: report it and go on.

- The type check, the metadata check and the three list checks: `npm run typecheck`
- The unit tests: `npx vitest run`
- Each skill's check script, as its `SKILL.md` gives it.

Then search every document and skill for the phrases of rule 7, and for stand-in names of the names file.

## 10. The report

Hand back one report, in this order. An empty section is written as "none", not left out.

1. **Not verified.** Every document, section or skill you did not verify, and why. This comes first.
2. **STOP points you hit,** each with what the document says, what the code does, and the file and line.
3. **Corrections made:** document, section, old value, new value.
4. **Names not in the names file,** and names the file gives that the code does not have.
5. **The six checks of section 4.3,** each with its result.
6. **The table of section 5:** each row, with what you wrote and where the fact comes from, or that it has no
   answer.
7. **`TO-ANSWER.md`:** each entry closed, with how (the lines of code, the test and its result, or the
   owner's answer) and where the answer was written; each entry still open, with what you tried.
8. **The performance suite:** what you changed in it, and each result file.
9. **The check scripts:** for each, that it passes here, and each planted mistake with whether it was caught.
10. **The output of the commands of section 9.**
11. **Text you removed or reworded because of rule 7,** with the old text.
12. **Anything else you noticed** that a reader of these documents should know.

## 11. What this work does not include

- Writing new documents. If a part of the actual repo has no document, say so in the report.
- Improving the wording of a document that is true, except where rule 7 asks for it.
- Fixing code that a document shows to be wrong. Report it.
- The questions in the owner's file of open production questions. They are the owner's.
