# For the agent: bring the docs and skills into the actual repo

You are working in the **actual repo**. The documents and skills you received were written in a **stand-in
repo**: the same code, with different names. Your job is to make them true for the actual repo, and to report
everything that did not fit.

You are done when a team member can read the docs here and find every name, file and number they mention in
the code in front of them.

## 1. The rules

These come before everything else in this file.

1. **Do not guess.** When something is not known from this file, the names file or the code, **STOP** and ask
   the owner. A guess that reads well is worse than a gap that is marked.
2. **The actual repo is right.** When a document and the code disagree, the code wins. You correct the
   document or you report; you never change code, a name, a file or a test to make it fit a document.
3. **Nothing silent.** Everything you changed, skipped, could not check or were unsure about goes into the
   report of section 8. "I assumed" is a report line, not a decision.
4. **You change documents and skills only.** Not source code, not tests, not migrations, not configuration.
   The exceptions are named where they apply and there are no others: the constants at the top of the
   skills' check scripts and one line of `package.json` (section 6.2), the files of the performance suite
   (section 6a), and a test that an entry of `docs/TO-ANSWER.md` asks for (section 5a).
5. **Do not commit or push** unless the owner asks.
6. **Do not connect to any database, and do not run integration tests,** unless the owner asks. Sections 3
   to 6 can be done by reading files and running the unit-level commands they name. Sections 5a and 6a need
   a database, and each says to wait for the owner to name it.

## 2. What you received

| Files | What they are |
|---|---|
| `docs/01-overview.md` to `docs/05-packages.md` | The design documents: the parts, and why each is built as it is. |
| `docs/06-conventions.md` | The rules new code follows. Its "Found" statements are counts made in the stand-in repo: count again here. |
| `docs/07-development.md` | How to build, run and test. It has three lines to fill, on the databases and the load test. |
| `docs/08-not-built.md` | What the Board does not do. Check each item: something listed as not built may exist in the actual repo. |
| `docs/09-operations.md` | What to watch and where to look when a board is wrong. Its section 7 is a list of things only the actual repo knows. |
| `performance/` (not under `docs/`) | The performance suite: a data generator, a writer, five k6 scenarios and a runner. Its `README.md` is a document like the others: translate and verify it. Then section 6a. |
| `docs/11-where-the-time-goes.md` | The stages of opening a board and of a change reaching it, with the limit and the measurement of each. Check every constant, setting and metric name; in production the metric names may be mapped. Its section 5 lists what cannot be measured yet: leave it, and report what the actual repo can already measure. |
| `docs/10-change-impact.md` | What happens when a thing is changed. Every row names a constant, a file or a function: check each one, and check each stated effect against the actual code. Its section 6 names metrics and endpoints that differ in the actual repo. |
| `docs/12-changing-the-board-sql.md` | Every way the Board's SQL is changed, with what was tried. Check each migration name, count, error message and command. |
| `packages/sql-migrations/README.md` (not under `docs/`) | How another service uses the migrations package. Translate and verify it like the others. |
| `docs/decisions/002-...`, `003-...` | Two decision records. |
| `.opencode/skills/add-board-filter` | Skill, with `scripts/check-board-filters.mjs`. |
| `.opencode/skills/add-flat-row-column` | Skill. |
| `.opencode/skills/add-group-or-sort-option` | Skill, with `scripts/check-api-enums.mjs`. |
| `.opencode/skills/add-graphql-operation` | Skill, with `scripts/check-graphql-operations.mjs`. |
| `.opencode/skills/change-board-sql` | Skill. |

**Before you start, you need two things from the owner. STOP if either is missing.**

- **The names file:** the file in the actual repo that maps each stand-in name to its real name. Ask for its
  path. Do not build one yourself from what looks alike.
- **Confirmation that the code these documents describe is in the actual repo.** Ask which commit or branch
  holds it. If a part is not there yet, that part's document is not verified; say so in the report.

## 3. Translate

### 3.1 What gets translated

Every stand-in name becomes its real name, in **all** of these places:

- **Names in backticks:** identifiers, table and column names, file and folder paths, package names, commands,
  environment variables.
- **Plain words of the domain in the running text.** The documents say things like "one row for each eagle".
  The animal words, the word for the product and the names of the realities are stand-ins too. Section 6 of
  `docs/01-overview.md`, "Words used in these documents", lists the main ones; the names file is the authority.
- **The diagrams.** Each of the first four documents has a Mermaid diagram. Its node labels hold class and
  table names. Translate them, and check that the diagram still parses: every node id unchanged, only the
  label text.
- **The skills:** the `name` and `description` at the top of each `SKILL.md` (the description is what makes
  the model choose the skill), every step, and every table.
- **File names and folder names** of the documents and skills themselves, where they hold a stand-in word.
  When you rename one, fix every link to it.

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

### 4.2 When the document and the code disagree

- **A plain fact differs** (a name, a path, a number, an item of a list): correct the document to match the
  code, and list the correction in the report with the old and the new value.
- **The design differs** (a step is missing, a mechanism works another way, a part does not exist): **STOP.**
  Do not rewrite the section. Report what the document says, what the code does, and where. The owner
  decides.
- **You cannot tell** which of the two it is: treat it as a design difference.

### 4.3 Checks that only you can make

These could not be checked in the stand-in repo. Each one is required.

1. **The time-critical filter's list.** `docs/05-packages.md` says the list of filters that activate
   `isTimeCritical` (`isTimeCriticalFilterActive`) copies the original service. Find the original's gate and
   compare the list item by item. Report every difference. Do not change the code.
2. **`characterType`.** `docs/decisions/003-...` says the original takes it on each of the listed operations
   and never reads it in SQL. Confirm both against the original. The owner expects to remove the field here
   unless it is really required: report anything that reads it.
3. **How subscriptions are served.** `docs/04-board-api-service.md` section 7.2 says the service has no
   WebSocket server of its own: the GraphQL module serves subscriptions, and the service adds three hooks
   (`graphql-websocket.options.ts`). An earlier version had its own server class. Confirm which of the two the
   actual repo has. If it has its own class, sections 7.2, 7.3, 7.4 and 7.10 do not describe it: **STOP** and
   report; do not rewrite them yourself.
4. **The logger and the metrics.** In the actual repo they are the organisation's own services. Wherever a
   document names the stand-in logger or a metric name, check what the code here really uses.
5. **The metadata check.** `tools/sql/verify-board-query-metadata.mjs` must be the version that reads every
   migration file in order, not the files `0001` to `0003` by name. The skill `add-flat-row-column` depends
   on it. If the actual repo has the older version, **STOP** and report.
6. **The trigger count.** Count the rows of `board.expected_source_triggers()` in the migration
   `board_source_triggers` of the actual repo, three triggers each, and compare with the number in the test
   `board-migrations.integration.spec.ts`, and with the number in `docs/02-board-database.md`,
   `docs/03-board-db.md`, `docs/08-not-built.md`, `docs/09-operations.md`, `docs/10-change-impact.md`,
   `docs/12-changing-the-board-sql.md` and the skill `change-board-sql`. No code reads the count.

## 5. The marked lines

The documents hold two kinds of marked line. Each is handled differently.

| Mark | What it means | What you do |
|---|---|---|
| **To fill in the actual repo** | Something that exists only here. | Section 5.1. |
| **Reason to confirm with the owner** | The owner has not yet said why this was chosen. The sentence after it is the writer's reading, not a fact. | **Leave it exactly as it is.** Do not answer it, do not remove the mark, do not turn the reading into a statement. List each one in the report so the owner sees what is still open. |

### 5.1 The lines to fill

Search the documents for the mark to find every one; the table below gives them by place. Four of the hits
are notes at the top of a document that explain the mark. For each line to fill: write
what is true here, from the code, in the style of the document around it. If you cannot find it in the code,
leave the mark and report it.

| Where | What to fill |
|---|---|
| `docs/01-overview.md`, the table of parts | The real client, in place of the stand-in client and web app. |
| `docs/01-overview.md` and `docs/04-board-api-service.md`, `searchEagleIds` | The real `convertToHebrewKeyboard`. In the stand-in it returns the text unchanged. Say what it does here. |
| `docs/03-board-db.md`, the logger and metrics | The services that replace them, and where the replacement is made. |
| `docs/03-board-db.md` 4.1, the second case | The steps of a change to a migration that a database has applied. **STOP** and ask the owner: they were never done. |
| `docs/11-where-the-time-goes.md`, the client's stage | The real client's own measurements, if it has any. |
| `docs/05-packages.md`, the client section | The real client. **STOP** and ask the owner whether to describe it or to remove the section: it is a different code base. |
| `docs/05-packages.md`, the web section | The same question, the same STOP. |
| `docs/07-development.md`, running the API service | Which database a developer points the service at. |
| `docs/07-development.md`, integration tests | How a developer gets a disposable database, and whether the tests run in the build pipeline. **These tests drop whole schemas; do not run them to find out.** |
| `docs/07-development.md`, the load test | That section describes the folder `loadtest/`, the older harness that section 6a says not to port. If the actual repo does not have it, replace the section by a pointer to `performance/README.md`. If it has it: where it runs, how it is started, what counts as a pass. |
| `docs/08-not-built.md`, `convertToHebrewKeyboard` | The real function. |
| `docs/decisions/003-...`, the last line | The enum values and where the field sits on each operation, from the real schema. |
| `docs/09-operations.md`, the marked lines and all of section 7 | Pods, logs, dashboards, alerts, who may run the repair actions. **STOP** and ask the owner for these; do not infer them from configuration files. |

The four notes are at the top of `01`, `03`, `07` and `09`. Remove a note when no marked line is left in its document.

## 5a. The questions the documents cannot answer: `docs/TO-ANSWER.md`

This file lists what the documents do not know yet. Working through it is part of this task, after the
verification of section 4.

- Read its rules first. They are binding: **a full answer or none.**
- For each entry, do what it names: **test it, or ask the owner.** There is no third way. Reading code and
  concluding is not a test. If you cannot run the test (no disposable database, no permission), **STOP** and
  ask the owner; do not write the answer you expect.
- A test that touches a database runs only on a database the owner named for it. Never choose one yourself.
- Write each full answer into the document the entry names, then delete the entry.
- If a full answer contradicts a sentence in a document, the document is wrong: correct it and list it in
  the report.
- Entries you could not close stay in the file, each with what you tried. When the file is empty, delete it
  and the lines that point to it.

## 6a. The performance suite: `performance/`

It was written and run here against the stand-in schema. In the actual repo:

1. **Translate** every name in its SQL, its writer, its board catalog (`k6/lib/boards.js`) and its operations
   (`k6/lib/documents.js`) with the names file. A name with no entry: **STOP** and ask.
2. **Make the operations equal to what the real client sends.** Find them in the real client's code. A
   scenario that asks for other fields measures another workload.
3. **Do not run the generator or the writer until the owner has named the database for it.** Both write to
   source tables. The writer refuses a database without the marker comment; never add that comment to a
   database yourself.
4. **Ask the owner for the real shape of the data** (`performance/README.md` section 8) before generating:
   the generator's proportions are guesses, and the results depend on them.
5. **Run every scenario once** in the environment the owner names, and report each result file. Save no
   baseline unless the owner says the run is good enough to be one.
6. **Fill section 8 of its README** with what you found, and remove section 7's figures: they are from
   another machine and another schema.

The folder `loadtest/` holds an older harness that cannot run without a lab that no longer exists. Do not
port it.

## 6. The skills

A skill is followed step by step by an agent that will not question it. A wrong path in a skill is worse than
a wrong path in a document.

### 6.1 Translate and verify, as sections 3 and 4

Every file a step names must exist. Every "copy from" example (`hasPartner`, `fang`, `HORNET`, `bankEagleIds`
and so on) must exist under its real name and still be an example of what the step says it is. An example
that does not exist here: **STOP** and report; do not pick another one yourself.

### 6.2 The check scripts

Each script has, at its top, the paths and names it looks for. These are the one piece of code you change.

1. Translate the constants: file paths, and the names the script searches for (schema names, function names,
   section markers such as `export const boardFiltersSchema = z.object({`).
   The three scripts of the skills are also run by `npm run typecheck`, through the script `check:api-lists` in
   `package.json`. If you move or rename a skill folder, that script's paths must follow; this is the one
   edit to `package.json` you may make.
2. **Run each script on the actual repo. It must pass.** A failure is either a constant you translated wrongly
   or a real difference in the repo. Find out which. A real difference is a finding: report it, do not edit
   the script to hide it.
3. **Prove each script can fail.** Copy the files it reads into a scratch folder outside the repository, plant
   each mistake below, and confirm the script names it. Do not plant a mistake in the working copy itself;
   the one exception is the last script, as said below the table. A check that cannot fail proves nothing.

| Script | Plant | It must report |
|---|---|---|
| `check-board-filters.mjs` | A filter in the schema only | Missing in each of the six other places |
| | A filter's SQL condition removed | No SQL condition reads it |
| `check-api-enums.mjs` | A value in the models only; a value in the API schema only | Each, with its side |
| `check-graphql-operations.mjs` | A schema field with no resolver; a resolver renamed; a resolver class taken out of the module | Each |
| `tools/sql/verify-board-query-metadata.mjs` | A scratch migration that adds a column to the flat table only | The column is unexpected |
| | A scratch migration that defines `board.changed_fields` again without one comparison | That column is missing |

For the last script the scratch migration has to sit in the real migrations folder while the check runs,
because the script reads the migrations beside itself. This is the one time a file is added there. Delete
it straight after, and confirm with `git status` that nothing is left.

### 6.3 What you do not do with a skill

Do not carry out a skill for real to "test" it: no new filter, column, option, operation or migration is
added by this work. The one exception is entry A9 of `docs/TO-ANSWER.md`, which asks for each skill to be
followed on a made-up change: only on a disposable database the owner named, and the made-up change is
discarded afterwards, not kept.

## 7. Commands

Run these from the repository root after sections 3 to 6, with 5a and 6a among them. All must pass. If one fails and it also fails on
the untouched branch, it is not yours: report it and go on.

- The type check and the metadata check: `npm run typecheck`
- The unit tests: `npx vitest run`
- Each skill's check script, as its `SKILL.md` gives it.

## 8. The report

Hand back one report, in this order. An empty section is written as "none", not left out.

1. **Not verified.** Every document, section or skill you did not verify, and why. This comes first.
2. **STOP points you hit,** each with what the document says, what the code does, and the file and line.
3. **Corrections made:** document, section, old value, new value.
4. **Names not in the names file,** and names the file gives that the code does not have.
5. **The six checks of section 4.3,** each with its result.
6. **Lines filled** (5.1), and lines still marked "To fill".
7. **Every "Reason to confirm with the owner" still open,** by document and section.
8. **`docs/TO-ANSWER.md`:** each entry closed, with how (the test and its result, or the owner's answer and
   its date) and where the answer was written; each entry still open, with what you tried.
9. **The check scripts:** for each, that it passes here, and each planted mistake with whether it was caught.
10. **The output of the commands of section 7.**
11. **Anything else you noticed** that a reader of these documents should know.

## 9. What this work does not include

- Writing new documents. If a part of the actual repo has no document, say so in the report.
- Improving the wording of a document that is true.
- Fixing code that a document shows to be wrong. Report it.
- The questions in the owner's file of open production questions. They are the owner's.
