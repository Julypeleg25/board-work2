# Board migrations: instructions

You install the Board database layer in this repository. All SQL is already written and reviewed. Your job is to
give the tool the actual names of the source tables and columns, run it, apply what it writes, and report.

Read this whole file before you do anything. Do the steps in order. Do not skip a step.

## Rules

1. **Never write or edit SQL.** Not in the templates, not in the rendered migrations, not to "fix" an error. The
   only file you edit is `names.json`.
2. **Never guess anything.** Not a name, not which table or column is meant, not a JSON key, not a command, not a
   database name, not what an unclear result means. Every name you put in `names.json` must be one you saw in the
   database catalog with the queries of step 2, and its meaning must be stated by `docs/herd-mapping.md` or by the
   owner. "It looks like the right one" is a guess. When you do not know: STOP and ask (see "How to ask").
3. **Never change or leave out anything silently.** Every `null` you write, every part the tool leaves out, every
   correction to `names.json`, every retry, every step you did not run, and every answer the owner gave you goes
   into the report, with the reason. Nothing is too small to write down.
   **Everything that has to be adapted, corrected, added or left out** to make the Board fit this repository
   (a name that differs, a type that differs, a missing column, a missing table, a view in place of a table, a
   column the owner has to add, an index, anything else) is handled in this order, with no exception: you
   ask the owner first, in full, as "How to ask" describes; you wait for the answer; you do what the answer
   says; you record it in the adaptations register (see "The adaptations register").
4. **When a step says STOP, stop.** Write what happened in the report (step 12), ask the owner as "How to ask"
   describes, and wait for the answer. Do not try another way. Do not continue with a later step meanwhile.
5. **Work only on the INT database.** Never run anything against production.
6. **Do not touch anything else.** No change to application code, to other migrations, to other Hasura metadata,
   or to source tables beyond what the migrations do.
7. Any error, warning or result that these instructions do not describe is a STOP. So is any instruction here that
   you find unclear or that does not fit what you see: ask, do not interpret.

## How to ask

Every question to the owner has these five parts, in full. Do not shorten them.

1. **Step:** the step and point of these instructions you are at.
2. **What you were looking for:** the key of `names.json`, or the command, or the result you needed.
3. **What you found:** the exact query or command you ran and its complete output, copied, not summarised.
4. **The question:** one question that the owner can answer with a name, a value, or yes/no. If there are several
   candidates, list every one of them and say what speaks for and against each. Do not recommend one as if it
   were decided.
5. **What you will do with each possible answer.**

Ask one question per unknown. Write the question and, when it comes, the owner's answer word for word into
section "Questions and answers" of the report. Act only on the answer; if the answer is unclear, ask again.

## The adaptations register

The register is section 15 of the report. Create it when you start step 2 and keep it current: add the entry
when you ask the question, not at the end. It is the one place where the owner sees, in order, everything in
which this repository differs from the reference and what was decided about it.

One entry for every thing that is not a plain one-to-one name. A reference key whose actual table or column
has another name is NOT an entry: that is the normal case and it is the table of step 3. These are entries:

| Category (use exactly these words) | When |
|---|---|
| `VIEW-AS-SOURCE` | The actual source is a view or materialized view, and a base table is used in its place |
| `MISSING-TABLE` | A table of `names.json` does not exist in the actual schema |
| `MISSING-COLUMN` | A column of `names.json` does not exist in the actual table |
| `COLUMN-TO-ADD` | The owner answered that a missing column will be added to the source table (to the replication) |
| `JSON-PATH` | A value is read from inside a JSON column |
| `TYPE` | The actual type of a column is not the type `NAMES.md` gives, or an `arrayTypes` question |
| `DATA` | The preflight check stopped on the data (duplicate values, NULLs, a value that is not a time) |
| `INDEX` | An index question, or an index the owner created by hand |
| `FIRST-PORT` | Anything about the earlier Board in this repository |
| `OTHER` | Anything else that had to be asked or decided |

The register is one table per category, in the order of the list above. A category with no entry is written
with the one line "none". Inside a category, entries are in the order of the keys in `names.json`. Each entry:

| Column | Content |
|---|---|
| Id | The category and a number, counted per category: `MISSING-COLUMN-1`, `MISSING-COLUMN-2`, ... The id never changes once given |
| Step | The step and point of these instructions where it came up |
| Key | The key of `names.json` it concerns (for example `moose.isRestricted`), or "none" |
| Found | What the database showed: the query and its result, or a pointer to where the report holds them |
| Question | The number of the question in section 9 of the report ("Questions and answers") |
| Owner's answer | Word for word |
| Done | Exactly what you did because of the answer: the value written into `names.json`, or "waited, then read the column again", or "nothing" |
| State | `open` (asked, no answer yet), `waiting for the owner` (the owner will change something first), or `closed` |

You do not continue past step 3 while an entry is `open` or `waiting for the owner`.

## What is in this folder

| File | What it is |
|---|---|
| `INSTRUCTIONS.md` | This file |
| `NAMES.md` | The meaning of every key in `names.json` |
| `OPERATIONS.md` | What to do after the install: status, draining the queue, cleaning the change log, rebuilding, removing everything, starting again from zero. Read it before step 10 |
| `names.json` | The file you fill in |
| `names.herd.json` | The same file, filled for the reference database. An example of the format |
| `render.mjs` | The tool. It writes the migrations and the check scripts from the templates and `names.json` |
| `templates/` | The reviewed SQL with placeholders for names. Do not edit |

## Step 1. Check the tool runs

Run, from this folder:

```
node render.mjs names.herd.json _selftest
```

Expected last lines: `Rendered 16 migrations to _selftest`. Then delete the `_selftest` folder.

If `node` is missing or older than version 18, or the output is different: STOP.

## Step 2. Fill in `names.json`

Open `NAMES.md` and keep it open. For each of the 15 tables in `names.json`:

1. Find the actual table. Sources, in this order: `docs/herd-mapping.md` in this repository (it maps the reference
   names to the actual names), then the existing Board migrations of the first port under the Hasura migrations
   folder (folders whose name contains `board`). The meaning in `NAMES.md` decides; a similar-looking name does not.
   If the mapping document does not name the table, or the two sources disagree, or more than one table fits the
   meaning: STOP and ask. The same holds for every column in point 4.
2. List the actual columns of that table with this query (replace `SCHEMA` and `TABLE`; keep the double quotes):

   ```sql
   SELECT attribute.attname AS column_name, format_type(attribute.atttypid, attribute.atttypmod) AS column_type
     FROM pg_attribute attribute
    WHERE attribute.attrelid = '"SCHEMA"."TABLE"'::regclass AND attribute.attnum > 0 AND NOT attribute.attisdropped
    ORDER BY attribute.attnum;
   ```

3. Check the table is an ordinary table (result must be `r`):

   ```sql
   SELECT relkind FROM pg_class WHERE oid = '"SCHEMA"."TABLE"'::regclass;
   ```

4. Write `schema`, `table` and every column name into `names.json`, copied from the query results. For each
   one, note where its meaning is stated (the line of `docs/herd-mapping.md`, the first-port migration file and
   line, or the owner's answer). You need this in step 3. A column whose meaning is stated nowhere: STOP and ask.
   **Names are written exactly as the query results show them, letter for letter, with the same upper and
   lower case.** The source tables of this repository use camelCase names (for example `updatedAt`,
   `candyFamily`). Keep them so. Never change a name to lower case, to snake_case, or to the spelling of the
   reference key on the left side. Do not add quotes; the tool adds the quotes the SQL needs. `"eagleIds"` on
   the left and `"realTrayIds"` on the right is correct; the left side is only the reference's word for it.
5. For the four array columns (`eagle.attackableIds`, `wolf.preyIds`, `wolf.hawkIds`, `elephant.eagleIds`), also
   write the `arrayTypes` entry of the column. Copy it from `column_type` in the result of point 2, by the small
   table under "Format" in `NAMES.md`: `character varying[]` (with or without a length) becomes `"varchar[]"`,
   `text[]` becomes `"text[]"`. Any other type: STOP and ask. Do not choose the one that "should work".
6. If `column_type` of any column you write is `json` or `xml` (or an array of them): STOP and ask. PostgreSQL
   cannot compare two values of these types, so the Board cannot notice a change in such a column. Do not write
   `null` to get past this; only the owner decides what happens with that column.

Special cases:

- **A source that is a view or a materialized view.** A trigger cannot be put on a view, so the Board always
  needs the table behind it. In this repository at least two sources are known to be read through a view or
  materialized view: **`hornet`** (the catalog) and **`mooseEssence`** (the essence lookup). The check of point 3
  tells you for every table: a result other than `r` means it is not an ordinary table. For each such source:

  1. Show its definition:

     ```sql
     SELECT pg_get_viewdef('"SCHEMA"."VIEW"'::regclass, true);
     ```

  2. List the columns of every table the definition reads, with the query of point 2.
  3. STOP and ask the owner, showing the definition and those column lists: "<key> is a view. Which table
     behind it holds <the columns `NAMES.md` lists for this key>, and under which column names?" Do not pick
     the table yourself, also when only one table is read: a view can rename, filter and combine columns.
  4. Write the base table and ITS column names (not the column names of the view) into `names.json`.
  5. Add a `VIEW-AS-SOURCE` entry to the adaptations register.

  If the columns come from two different tables, or the view filters rows, or it computes a column instead of
  copying it: say so in the question. The owner decides; you do not work around it.
- **`mooseEssence`.** It is expected to be a materialized view: handle it as the point above describes. If the `moose` table has no column that points to a lookup of names, do not decide
  that yourself: STOP and ask the owner "Is there a lookup table that gives the moose its essence name? I found
  these columns in <actual moose table>: <the full column list>." Only when the owner answers that there is none,
  set `"mooseEssence": null` and `"essenceId": null` in `moose`, and write the question and the answer in the
  report.
- **`moose.name` and `badger.name`.** Each is the display name of that entity. First look for a column of its
  own in the query result of point 2. If there is none, the name is a value inside a JSON column of that table.
  Do not guess which key, and do not pick one because it looks like a name. If `docs/herd-mapping.md` states the
  JSON column and the key path, use them. If it does not: STOP and ask the owner this exact question, once for
  each of the two: "Where is the display name of <actual table>? Give me the column, or the JSON column and the
  key path inside it, or say that there is none." Continue only with the owner's answer, and write the answer in
  the report. Then write the object form that `NAMES.md` describes under "Format". Then check it returns names (replace the
  capital words; `KEY,INNERKEY` is the path, comma-separated, no spaces):

  ```sql
  SELECT count(*) AS total_rows, count("JSONCOLUMN" #>> '{KEY,INNERKEY}') AS rows_with_a_name,
         min("JSONCOLUMN" #>> '{KEY,INNERKEY}') AS example
    FROM "SCHEMA"."TABLE";
  ```

  If `rows_with_a_name` is 0 while `total_rows` is not 0, the path is wrong: STOP. Write `null` only when the owner
  answered that there is none, and write in the report that a change to that name will not be reported.
- **A column you cannot find.** Never write `null` on your own and never take a column that "looks close".
  STOP and ask the owner, giving the key, its meaning from `NAMES.md` and the full column list of the actual
  table: "I cannot find <key> in <actual table>. Does it exist under another name, will you add it to the
  table, or does it not exist?" The owner has three possible answers:

  1. **Another name.** Write that name. No register entry is needed if the column is in the column list;
     if it is not in the list: ask again.
  2. **"I will add it."** The source tables are filled by a replication, and the owner adds missing columns
     to it by hand. This is the expected answer for version columns in particular (a column named like
     `entityVersion`, `dataVersion` or `sequence`) and can be the answer for any other column. Add a
     `COLUMN-TO-ADD` register entry with state `waiting for the owner`, and wait. Do not add the column
     yourself: no `ALTER TABLE`, no migration, no change to the replication. When the owner says it is there,
     run the column query of point 2 again, copy the new result into the report, check the column is in it
     with the name and type the owner gave, write it into `names.json`, and close the entry. If it is not
     there: tell the owner what the query shows, and keep waiting.
  3. **It does not exist and will not be added.** If the key is marked "may be null" in `NAMES.md`, write
     `null` (without quotes) and add a `MISSING-COLUMN` entry. If it is not marked "may be null", the Board
     cannot work without it: tell the owner exactly that, and STOP.
- **`eaglePolicy.eagleId` and `eagleScore.eagleId`** are two different actual columns in two different tables. Look
  each one up in its own table.
- **`board`.** Leave `"words": {}` and `"identifiers": {}` unless the owner gave you their content.

## Step 3. Owner review of the names. STOP.

Write the two tables below into the report and STOP until the owner approves both, in writing. The first has one
row per key of `names.json`, with no key left out.

| Key | Actual name | Actual type | Where you found it |
|---|---|---|---|
| eagle (table) | `schema.table` | table | `docs/herd-mapping.md` line … |
| eagle.featherCode | … | … | … |
| eagle.attackableIds | … | `character varying[]` | … |
| eagle.arrayTypes.attackableIds | `varchar[]` | (copied from the row above) | query result of step 2 |

"Actual type" is `column_type` copied from the query result of step 2, never typed from memory. The four
`arrayTypes` entries each get their own row.

The second table has one row for every value that is `null` and every value written as a JSON path:

| Key | Value | What the Board will do without it | The owner's answer that allows it |
|---|---|---|---|
| moose.isRestricted | null | not compared: a change to it is not reported | "…" (quoted) |

Take "what the Board will do without it" from `NAMES.md`; if you cannot tell, write "not known" and ask.

A wrong name that exists in the database is not caught by any check. This review is the only protection.

**After this approval `names.json` is frozen.** If a later step makes you change it, for any reason, write the
old value, the new value and the reason into section "Changes after approval" of the report, and come back to
this step for a new approval before you render again.

## Step 4. Choose the migration version

Look at the folder names under the Hasura migrations folder of the database (for example
`hasura/migrations/default/`). Each begins with a number. Take the highest number, add 1000, and write the result
as `firstMigrationVersion` in `names.json`. It must have 13 digits. Write into the report the folder you looked
in, the highest number you found and the number you chose. If there is more than one migrations folder, or you
are not sure which database the Board belongs to: STOP and ask.

Do not delete, rename or edit any existing migration folder, including those of the first Board port.

## Step 5. Render

```
node render.mjs names.json rendered
```

- If it prints `RENDER FAILED`, copy the whole message into the report. If it names a key that is empty or
  misspelled compared with the catalog, correct that key as step 3 describes under "frozen" (record it, get a new
  approval), then run again. If it says "Stop and report this to the owner", or you do not understand the
  message: STOP.
- On success it writes the folder `rendered/` with:
  - `migrations/` : 16 folders, each with `up.sql` and `down.sql`
  - `checks/01-preflight.sql`, `checks/02-after-install.sql`, `checks/03-trigger-smoke.sql`
  - `probe/` : one migration used only in step 7
  - `operations/` : the scripts that `OPERATIONS.md` uses. Do not run them as migrations
  - `RENDER_REPORT.md` : what was written and what was left out

Copy the content of `RENDER_REPORT.md` into the report. Every line under "Parts left out" must match a `null`
that the owner approved in step 3. A left-out part that the owner did not approve: STOP.

## Step 6. Preflight

Run `rendered/checks/01-preflight.sql` on INT **with the same database user that Hasura uses**. It only reads.
It holds two queries.

- First query: every row with level `STOP` is a problem. If the problem says a name does not exist, compare the
  name with the catalog (step 2). If it is a spelling difference from the catalog, correct `names.json` as step 3
  describes under "frozen" (record it, get a new approval) and go back to step 5. For any other `STOP` row,
  including a wrong type: STOP and ask. Never change a name to make a check pass.
  A row with level `INFO` is not a problem; copy it into the report.
- Second query: it must return no rows. Any row: STOP.

Copy both results into the report.

## Step 7. Prove that a migration runs in one transaction

1. Copy the folder inside `rendered/probe/` into the Hasura migrations folder of the database.
2. Apply only that migration, with the command this repository uses to apply migrations. Look for `hasura migrate`
   in `package.json` scripts and in the CI files and use the same form. Write into the report where you found it
   and the exact command you ran. If there is none, or you are not sure of the database name or the endpoint:
   STOP and ask the owner for the exact command. For reference only, the standard form is:

   ```
   hasura migrate apply --database-name <DATABASE> --version <PROBE VERSION> --type up
   ```

3. The migration must **fail** with the message `BOARD PROBE GOOD: this failure is expected`.
4. Run this query. It must return one row with NULL:

   ```sql
   SELECT to_regclass('public.board_transaction_probe');
   ```

5. Delete the probe folder from the Hasura migrations folder.

If the migration succeeded, or the message is `BOARD PROBE BAD`, or the query returns a table name: STOP. The
Board migrations are not safe to apply when a migration is not one transaction.

## Step 8. Copy the migrations

Copy the 16 folders from `rendered/migrations/` into the Hasura migrations folder of the database. Do not change
their names or content.

## Step 9. Apply, one migration at a time

Tell the owner before you start: migration `board_source_indexes` blocks writes to a source table while it builds
an index on it, and migration `board_initial_build` blocks writes to the source tables until it finishes.

Apply the 16 migrations in order of their number, one at a time, each with the command of step 7 and its own
version. For each one write down the start time, the end time and the full output.

- A migration that fails is rolled back by the database as a whole. Do not apply the next one. Do not retry. STOP.
- `canceling statement due to lock timeout` means another session held a lock for more than 5 seconds. This one
  error may be retried once, after a minute. Write the failure and the retry into the report. A second failure:
  STOP.

## Step 10. Check the install

1. Run `rendered/checks/02-after-install.sql`. Every row of the first result must show `ok = true`. The two
   results after it must be empty.
2. Run `rendered/checks/03-trigger-smoke.sql`. It changes nothing (it ends with ROLLBACK). The output must
   contain `BOARD SMOKE PASSED` and no error.

3. Run `rendered/operations/01-status.sql` and copy its full output into the report. Compare it with "Healthy
   means" in section 2 of `OPERATIONS.md`.

Anything else: copy the output into the report and STOP.

## Step 11. Roll back and apply again

This proves the migrations can be removed cleanly.

1. Roll back the 16 migrations, highest number first, one at a time (standard form:
   `hasura migrate apply --database-name <DATABASE> --version <VERSION> --type down`).
2. Run these queries. Expected results: `NULL`, `0`, `0`.

   ```sql
   SELECT to_regnamespace('board');
   SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'board\_%';
   SELECT count(*) FROM pg_class WHERE obj_description(oid, 'pg_class') = 'board source index';
   ```

3. Apply the 16 migrations again as in step 9, and repeat step 10.

Any failure: STOP.

## Step 12. Report

Write `docs/board-install-report.md` with exactly these sections:

1. **Names.** The table of step 3 and the owner's approval.
2. **Render report.** The content of `rendered/RENDER_REPORT.md`.
3. **Preflight.** Both results of step 6.
4. **Transaction probe.** The command, its output, and the result of the query.
5. **Apply.** One row per migration: version, name, start, end, duration, result. First apply and second apply.
6. **Checks.** The full output of both scripts of step 10, after the first and after the second apply.
7. **Rollback.** The three query results of step 11.
8. **Stops.** Every STOP you reached: the step, the full error or result, and what you had done before it.
9. **Questions and answers.** Every question you asked, in the five parts of "How to ask", and the owner's answer
   word for word. If you asked nothing, write "none".
10. **Nulls and left-out parts.** The second table of step 3, and for each row the line of `RENDER_REPORT.md` it
    caused.
11. **Changes after approval.** Every change to `names.json` after step 3: old value, new value, reason, and the
    new approval. If there were none, write "none".
12. **Retries and deviations.** Every retry, and everything you did that these instructions do not describe word
    for word, with the reason. If there were none, write "none".
13. **Open jobs.** State that nothing drains the queue and nothing cleans the change log until the owner sets up
    the two jobs of section 1 of `OPERATIONS.md`, and give the queue and change-log numbers from the last status.
14. **Files.** Every file you created or changed in the repository.
15. **Adaptations register.** As "The adaptations register" describes: one table per category in the fixed
    order, "none" for an empty category, every entry `closed`, or the report says plainly which are not.

Write only what you ran and saw. If you did not run a step, write "not run" and why. Do not summarise an output
that these instructions tell you to copy. Do not write that something "works" or "is fine" without the output
that shows it.

## Not part of this task

Do not add Hasura metadata for the Board tables. Do not change the application. Do not build or schedule a queue
worker or a cleanup job. Do not change the job that replaces the source tables. The owner handles these
separately. Draining the queue, cleaning the change log, rebuilding, removing and re-installing by hand are
described in `OPERATIONS.md`; do each of them only when the owner asks for it.
