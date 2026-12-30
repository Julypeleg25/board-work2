# Board install: instructions

You replace the earlier Board database layer of this repository with a new, clean set of 14 migrations,
install it on the INT database, add the maintenance timer to the replicator, and leave the documents
of the Board in `docs/board/`. All SQL is already written. Your work is to give the tool the names, run it,
put its output in place, run the commands of these instructions, check, and report.

Read this whole file before you do anything. Do the steps in order. Do not skip a step.

## Rules

1. **Never write or edit SQL.** Not in the templates, not in a rendered migration, not to "fix" an error.
   In `board-kit/` the only file you edit is `names.json`. In the replicator you change only what
   step 8 names.
2. **The names this repository uses today are correct.** Tables, columns, schemas, and the Board's own
   words as the earlier names file gives them. Never rename, correct or "improve" one. The one change is
   the key `isBlocked`, as step 2 describes. If a name does not match what this kit expects, you report it
   and ask; you do not change it.
3. **Never guess anything.** Not a name, not a command, not an option of a command, not a database, not a
   file, not what an unclear result means. When you do not know: STOP and ask (see "How to ask").
4. **Nothing happens silently.** Every retry, every step you did not run, every difference from what a
   step expects, and every answer of the owner goes into the report, with the reason.
5. **Only the INT databases.** Never run anything against a database of another environment.
6. **The owner's yes comes first.** Before every command that changes the database, and before every
   commit and every push, you show the owner the exact commands or the exact list of files, and wait for
   a yes. A yes covers only what you showed. Commands that only read need no yes.
7. **Hasura CLI.** You use only these forms: `hasura migrate status`, and `hasura migrate apply` with
   `--version <number> --type down` or `--type up`, and in step 13 `hasura migrate apply` without a
   version. `--skip-execution` only where step 10 says so. Never `migrate delete`, `migrate squash` or
   a `metadata` command unless the owner tells you to in an answer. Every command gets this repository's
   own options (project folder, endpoint, admin secret), which the owner gave you before step 1.
8. **When a step says STOP, stop.** Write what happened into the report, ask the owner as "How to ask"
   describes, and wait. Do not try another way. Do not continue with a later step meanwhile.
9. Any error, warning or result that these instructions do not describe is a STOP. So is any instruction
   here that you find unclear or that does not fit what you see.

## How to ask

Every question to the owner has these five parts, in full.

1. **Step:** the step of these instructions you are at.
2. **What you needed:** the name, the command, or the result.
3. **What you found:** the exact command or query you ran and its complete output, copied, not summarized.
4. **The question:** one question that the owner can answer with a name, a value, or yes or no. If there
   are several candidates, list every one and say what speaks for and against each. Do not present one as
   decided.
5. **What you will do with each possible answer.**

Write every question and the owner's answer, word for word, into section 11 of the report. Act only on
the answer. If the answer is unclear, ask again.

## Realities

This repository serves several realities. Each reality has its own database and its own Hasura. Every
Hasura applies the same migrations folder, so the 14 migrations exist once and a push installs the Board in
every reality, each when its own Hasura container starts. The replicator is one program that writes the
source tables of every reality.

Before step 1 the owner tells you which realities exist on INT and, for each one, the options of the
Hasura commands and how to run SQL on its database. If you were not told: STOP and ask.

- **Done once:** steps 1, 2, 4, 5, 7, 8, 11, 12, 15, 16.
- **Done once for each reality on INT,** every command and every query of the step, against that reality's
  Hasura and that reality's database: steps 3 (points 3 and 4, and the column "Applied on INT", which
  becomes one column for each reality), 6, 9, 10, 13 and 14. The report keeps every output with its reality
  next to it.
- In step 10, finish one reality completely, "After every way" included, before you start the next.
- Step 12 is allowed only when step 10 is finished for every reality on INT. A reality that still has the
  earlier Board fails at the migration `board_schema`, and its new Hasura container does not start.
- There is one names file for all realities. If a check or a query gives a different result in one reality
  than in another, or the Hasura database name is not the same in every reality: STOP.

## What is in this folder

| File or folder | What it is |
|---|---|
| `INSTRUCTIONS.md` | This file |
| `NAMES.md` | The meaning of every key in `names.json` |
| `names.json` | The names file. In step 2 you replace its content with the names of the earlier install |
| `names.herd.json` | The same file, filled for the reference database. An example of the format |
| `render.mjs` | The tool. It writes the migrations, the documents and the timer file for the names you give |
| `templates/` | The SQL of the 14 migrations, with placeholders for names. Do not edit |
| `repo-docs/` | The documents of the Board, with placeholders. Do not edit |
| `replicator/` | The maintenance timer for the replicator. Do not edit |

Commands of these instructions that begin with `node render.mjs` are run inside `board-kit/`. Paths that
begin with `docs/` are relative to the repository root.

## The steps at a glance

| Part | Steps | Changes |
|---|---|---|
| A. Prepare | 1 to 6 | Only files in `board-kit/` |
| B. Put the files in place | 7 to 8 | Files of the repository. Nothing in the database |
| C. Replace the Board on INT | 9 to 15 | The INT database, one commit and push, then a second one for the timer switch |
| D. Report | 16 | `docs/board/install-report.md` |

# Part A. Prepare

## Step 1. Check that the tool runs

```
node render.mjs names.herd.json _selftest
```

The last line must be `Rendered 14 migrations to _selftest`. Then delete the folder `_selftest`.

If `node` is missing or older than version 18, or the output is different: STOP.

## Step 2. Take the names from the earlier install

The names were found, checked and approved in the earlier install. You do not look them up again.

1. The earlier names file is `board-kit-previous/names.json` in the repository root (Part 1 of the start
   document put the earlier kit there). If it is not there: STOP and ask the owner where the names file of
   the earlier install is.
2. Replace the content of `board-kit/names.json` with the content of that file.
3. In `source.moose.columns` the earlier file has the key `isBlocked`. Rename this key to `isPrevented`.
   Do not change its value: the value is the actual column name, and it is correct. If the key
   `isBlocked` is not there, or `isPrevented` is already there: STOP.
4. Search the whole file for the text `blocked`, ignoring upper and lower case. Write every hit into the
   report. A hit that is the value of a source column is an actual name: leave it. A hit inside `board`
   (`words` or `identifiers`), as a key or as a value: STOP and ask the owner for the new entry, and say
   that the Board's own column `moose_is_blocked` is named `moose_is_prevented` in this kit.
5. Add three keys directly under `firstMigrationVersion`, with empty values for now, as `NAMES.md` shows
   under "Format": `hasuraDatabase`, `maintenanceTimerFile`, `maintenanceTimerSwitch`. Steps 3 and 4 fill
   them.
6. Change nothing else in the file. Write into the report the complete difference between the earlier
   file and the new one.

## Step 3. List the earlier Board migrations. STOP for the owner.

This step only reads.

1. Find the Hasura migrations folder of the INT database. If there is more than one database folder and
   you are not sure which one holds the Board: STOP and ask. Write the database name into `names.json` as
   `hasuraDatabase`.
2. List every folder in it whose name contains `board`, ignoring upper and lower case.
3. Run `hasura migrate status --database-name <hasuraDatabase>` and copy the complete output into the
   report.
4. Search the Hasura metadata folder for anything that names the schema `board` (a tracked table, a
   function, a relationship, a permission, an event trigger). Copy every hit into the report.
5. Write this table into the report, one row per folder of point 2, highest version first:

   | Version | Name | Group | Folder in the repository | Applied on INT |
   |---|---|---|---|---|

   Group is `previous kit` when the name after the version is one of these 16: `board_remove_first_port`,
   `board_schema`, `board_tables`, `board_indexes`, `board_source_indexes`, `board_row_sync`,
   `board_sync_queue`, `board_source_lookups`, `board_entity_trigger_functions`,
   `board_membership_trigger_functions`, `board_notification_trigger_functions`, `board_source_triggers`,
   `board_maintenance`, `board_health`, `board_initial_build`, `board_finish_build`. Otherwise the group
   is `other`.
6. Take the highest version number of all folders of the migrations folder, Board or not. Add 1000. Write
   the result into `names.json` as `firstMigrationVersion`. It must have 13 digits; if it does not: STOP.

Then STOP and ask the owner these four questions in one message, with the table and the hits of point 4:

1. "These folders are the earlier Board. In step 10 the earlier Board is removed from INT and Hasura's
   record of each of these versions is removed, and in step 11 all of them are deleted from the repository. Is the list complete
   and correct?"
2. For every folder of the group `other`, one question: "Shall <folder> be undone with its `down.sql`,
   shall only its record be removed from Hasura, or shall it stay as it is?"
3. Only if point 4 found a hit: "The Hasura metadata names the schema `board` in these places. Removing
   the earlier Board breaks them. What shall happen to them?"
4. "Which other environments deploy this repository, and is an earlier Board applied in any of them? From
   the commit of step 12 on, Hasura installs the new Board in every environment that deploys it. An
   environment that still has an earlier Board fails there at the migration `board_schema`, and its new
   Hasura container does not start, until the earlier Board is removed from it as in step 10."

Continue only when all four are answered.

## Step 4. Ask where the maintenance timer goes. STOP for the owner.

The Board needs two database functions called for as long as it is installed. Both write, so they must be
called on the primary database. The service that reads the Board is connected to a read replica and cannot
call them. The replicator does it, with the file `replicator/board-maintenance.ts` of this kit and one
timer for each reality. Read that file.

First find the replicator: the program that writes the source tables. Its main file has a function
`init()` that starts the replicators, the health server and the replication monitors. If you are not sure
which program it is, or its code is not in this repository: STOP and ask. Do not look for another place to
put the timer.

Then look in the replicator for the answers to the questions below, and ask the owner all nine in one
message. For each one, say what you found and where; the owner confirms or corrects.

1. "Is this the main file of the replicator, and is this its `init()` function?" Quote the function.
2. "Which realities does the replicator serve, and which object is the Knex connection to each reality's
   database?" Quote the code, without any value of the configuration.
3. "Does each of these Knex connections point to the primary database of its reality, the one the
   replicator writes the source tables to? Which database user does each connect with on INT, and which
   database user does Hasura use for that reality on INT?"
4. "Is the replicator written in TypeScript, and is `knex` already one of its dependencies?"
5. "In which folder of the replicator shall `board-maintenance.ts` be placed?"
6. "How does the replicator read a configuration value for one reality? I propose one true-or-false
   switch for each reality, next to that reality's database settings, named `boardMaintenanceEnabled`. Is
   the name and the place right, and in which files are its values for each environment set?"
7. "With which call does the replicator write an error with its error object to its log?"
8. "Does the replicator have code that runs when the program shuts down?" Quote it, or say that you found
   none and list what you searched for.
9. "After every queue drain the timer reports three numbers of the queue of one reality: `queuedRows`,
   `failedRows` and `oldestWaitingSeconds` (null when no row waits). With which calls does the replicator
   record a number as a metric (a gauge), with the reality as a label? Under which three metric names shall
   they be recorded, and which value is recorded when `oldestWaitingSeconds` is null?" Quote one existing
   call that records a gauge. If the replicator records no metrics at all, say so and list what you
   searched for; the owner then decides what is done with the numbers.

After the answers:

- Write the path of the file (folder of answer 5 plus `board-maintenance.ts`, from the repository root)
  into `names.json` as `maintenanceTimerFile`, and the name of the switch as `maintenanceTimerSwitch`.
- If the replicator is not TypeScript, or `knex` is not one of its dependencies, or it has no Knex
  connection for each reality: STOP. The timer file does not fit; the owner decides.
- If the answer to the first part of question 3 is not a clear yes for every reality: STOP.
- For each reality where the two database users of answer 3 are different, run this on that reality's INT
  database (it only reads) and copy the result into the report:

  ```sql
  SELECT pg_has_role('REPLICATOR_USER', 'HASURA_USER', 'USAGE');
  ```

  If the result is not `t`: STOP and tell the owner: "The replicator's database user for reality N cannot
  use the schema `board`. The timer would fail with permission denied. The user must be the one Hasura
  uses or a member of that role." You do not grant anything.

## Step 5. Render

```
node render.mjs names.json rendered
```

- If it prints `RENDER FAILED`: copy the whole message into the report and STOP. Do not change a name to
  make it pass.
- On success the last line is `Rendered 14 migrations to rendered`, and the folder `board-kit/rendered/`
  holds:
  - `migrations/`: 14 folders, each with `up.sql` and `down.sql`
  - `docs/board/`: seven documents and the folder `checks/` with two SQL scripts
  - `replicator/board-maintenance.ts`
  - `RENDER_REPORT.md`

Then:

1. Copy the content of `RENDER_REPORT.md` into the report. Every line under "Parts left out" must belong
   to a value that is `null` in the earlier names file. A left-out part without such a `null`: STOP.
2. Search the folder `rendered/` for the texts `isBlocked` and `is_blocked`. There must be no hit. A hit:
   STOP.

## Step 6. Run the check before the install

Run `rendered/docs/board/checks/01-before-install.sql` on INT with the database user that Hasura uses. It
only reads. It holds two queries. Copy both results into the report.

At this point the earlier Board is still installed, so the expected result is:

- first query: exactly one row, with the check name `existing board schema`;
- second query: no rows.

Any other row: STOP. A row that says a table or a column does not exist, or has another type, means this
kit and this repository do not match in that place. Report it. Do not change the name.

If the first query returns no rows at all, the database has no schema `board`. Write that into the report
and continue; step 10 will then find nothing applied.

# Part B. Put the files in place

Nothing in this part touches the database, and nothing is committed yet.

## Step 7. Documents and migrations

1. Copy the folder `rendered/docs/board/` to `docs/board/` in the repository root. If `docs/board/`
   already exists: STOP and ask.
2. Copy the 14 folders of `rendered/migrations/` into the Hasura migrations folder of the database. Do
   not change their names or their content.
3. Do not delete the earlier Board folders yet. Step 10 needs their `down.sql`.

## Step 8. The maintenance timer in the replicator. STOP for the owner.

1. Copy `rendered/replicator/board-maintenance.ts` to the path `maintenanceTimerFile`. Do not change it.
2. Add the switch for each reality to the configuration of the replicator, in the way answer 6 of step 4
   describes, with the value false for every reality in every environment, INT included. It is turned on
   in step 14.
3. In the replicator's main file, import `startBoardMaintenance` from the timer file. In `init()`, add the
   lines below after the first log line and before the `await Promise.all(`. They must come before the
   `await`, because the replicators may run for as long as the program runs.

   If the replicator has no shutdown code (answer 8 of step 4), add exactly this:

   ```ts
   for (const reality of REALITIES) {
     if (SWITCH_OF(reality)) {
       startBoardMaintenance(
         KNEX_OF(reality),
         (message, error) => LOG_ERROR(`${message} (reality ${reality})`, error),
         (queueState) => RECORD_QUEUE_STATE(reality, queueState),
       );
     }
   }
   ```

   If it has shutdown code, add this instead, and in the shutdown code, before the database connections
   are closed, add `stopBoardMaintenance.forEach((stop) => stop());`:

   ```ts
   const stopBoardMaintenance = REALITIES
     .filter((reality) => SWITCH_OF(reality))
     .map((reality) =>
       startBoardMaintenance(
         KNEX_OF(reality),
         (message, error) => LOG_ERROR(`${message} (reality ${reality})`, error),
         (queueState) => RECORD_QUEUE_STATE(reality, queueState),
       ),
     );
   ```

   `REALITIES` is the list of realities of answer 2: an existing constant of the main file if there is
   one, otherwise the list written the way the code writes realities elsewhere. `SWITCH_OF(reality)` reads
   the switch of one reality (answer 6). `KNEX_OF(reality)` is the Knex connection of one reality (answer
   2), obtained the way the main file already obtains it. `LOG_ERROR` is the call of answer 7, written the
   way the replicator writes it. `RECORD_QUEUE_STATE(reality, queueState)` records the three numbers of
   `queueState` the way answer 9 describes, under the names the owner gave; if it needs more than one line,
   write it as a function in the main file, next to `init()`, and add nothing else to that function. If a placeholder cannot be filled without a guess: STOP and ask.
4. Do not call the two functions from the code that writes the source tables. Do not add shutdown code
   where there is none. Do not create a new database connection.
5. Change nothing else in the replicator: no refactoring, no renaming, no new dependency.
6. Run the type check, the build and the tests of the replicator with the commands the repository uses
   for them. If you do not know them: ask. A failure: STOP.

Then STOP: show the owner the complete difference of the replicator's files and the outputs of point 6,
and wait for the approval. Write the approval into the report.

# Part C. Replace the Board on INT

Do steps 9 to 12 in one sitting. Between step 10 and the deploy of step 12 the INT database has no Board,
while the Hasura container that is running on INT still holds the earlier migration folders. If that
container restarts in between, it installs the earlier Board again. Step 12 notices that.

## Step 9. Ask for the go-ahead

Tell the owner, in one message:

- "I am ready to replace the Board on INT. Step 10 removes the earlier Board there: its triggers, its
  functions and the schema `board` with all its rows. From then until the deploy of step 12 has finished,
  INT has no Board."
- the three results of "First, look" in step 10, which you run now, the way they lead to, and the exact
  commands of that way, in order;
- the list of files of step 12.

Wait for the yes.

## Step 10. Remove the earlier Board from INT

The earlier Board is removed in one of three ways. Which one applies is decided by what the database
shows, not by you. Write into the report which way was taken and why.

**First, look.** Run these three queries and copy the results into the report:

```sql
SELECT to_regnamespace('board');
SELECT count(*) FROM pg_trigger source_trigger
  JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
 WHERE NOT source_trigger.tgisinternal
   AND (source_trigger.tgname LIKE 'board\_%' OR trigger_function.pronamespace = to_regnamespace('board'));
SELECT count(*) FROM pg_class WHERE obj_description(oid, 'pg_class') = 'board source index';
```

- All three are `NULL`, `0`, `0`: the earlier Board is already gone from the database. Take way A.
- Anything else: take way B.

**Way A. The database has no Board, only Hasura's records are left.** For every earlier Board folder that
the status of step 3 shows as applied on INT, highest version first, one at a time:

```
hasura migrate apply --version <VERSION> --type down --skip-execution --database-name <hasuraDatabase>
```

With `--skip-execution` Hasura runs no SQL and only removes its record of the version. Copy every output.
A command that fails: STOP. Then go on with "After every way".

**Way B. Undo each migration with its own `down.sql`.** For every folder of the group `previous kit` that
is applied on INT, highest version first, one at a time:

```
hasura migrate apply --version <VERSION> --type down --database-name <hasuraDatabase>
```

Copy the complete output of each command into the report.

- The one error `canceling statement due to lock timeout` may be tried again once, after one minute.
- Any other failure: do not run the next command. Copy the complete error text, exactly as the command
  printed it, and STOP. Ask the owner: "The `down.sql` of <folder> failed with this error. Shall I remove
  the earlier Board with way C?" Do not explain the failure with a reason you did not see in the output.

For every folder of the group `other`: do what the owner answered in step 3, with the exact command the
owner gave or confirmed. Then go on with "After every way".

**Way C. Remove everything of the earlier Board in one transaction. Only on the owner's yes, after a
failed way B.** Before you ask, run this query and show the owner its complete output: it lists what is in
the schema `board` today.

```sql
SELECT relkind, relname FROM pg_class WHERE relnamespace = to_regnamespace('board') AND relkind IN ('r', 'v', 'm')
 ORDER BY 1, 2;
```

After the yes, run exactly this, as one script, with the database user that Hasura uses. It drops every
trigger that calls a function of the schema `board`, every index the Board created on a source table, and
the schema with everything in it. Copy the complete output, every NOTICE included: the notices name each
object that was dropped. If a notice names an object outside the schema `board`, tell the owner.

```sql
BEGIN;
SET LOCAL lock_timeout = '30s';
DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT source_trigger.tgname AS trigger_name, source_trigger.tgrelid::regclass AS source_table
      FROM pg_trigger source_trigger
      JOIN pg_proc trigger_function ON trigger_function.oid = source_trigger.tgfoid
     WHERE NOT source_trigger.tgisinternal AND trigger_function.pronamespace = to_regnamespace('board')
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', target.trigger_name, target.source_table);
  END LOOP;
  FOR target IN
    SELECT board_index.oid::regclass AS index_name
      FROM pg_class board_index
     WHERE board_index.relkind = 'i' AND obj_description(board_index.oid, 'pg_class') = 'board source index'
  LOOP
    EXECUTE format('DROP INDEX %s', target.index_name);
  END LOOP;
END $$;
DROP SCHEMA board CASCADE;
COMMIT;
```

If it fails, nothing was changed: the transaction is rolled back. `canceling statement due to lock
timeout` may be tried again once, after one minute. Any other error: STOP. After it succeeded, remove
Hasura's records as way A describes, for every earlier Board version that the status still shows as
applied.

**After every way.**

1. Run the three queries of "First, look" again. Expected: `NULL`, `0`, `0`. If a result is different,
   run the two queries below, copy their output into the report, and STOP. You do not drop anything
   yourself.

   ```sql
   SELECT trigger_table.relnamespace::regnamespace AS table_schema, trigger_table.relname AS table_name,
          source_trigger.tgname AS trigger_name, source_trigger.tgfoid::regproc AS trigger_function
     FROM pg_trigger source_trigger
     JOIN pg_class trigger_table ON trigger_table.oid = source_trigger.tgrelid
    WHERE NOT source_trigger.tgisinternal AND source_trigger.tgname LIKE 'board\_%'
    ORDER BY 1, 2, 3;
   SELECT relkind, relname FROM pg_class WHERE relnamespace = to_regnamespace('board') ORDER BY 1, 2;
   ```

2. Run `hasura migrate status --database-name <hasuraDatabase>` and copy the output. No earlier Board
   version may show as applied to the database. The 14 new versions show as not applied.
3. Run `rendered/docs/board/checks/01-before-install.sql` again. Both queries must return no rows. Any
   row: STOP.

## Step 11. Delete the earlier Board folders

Delete from the Hasura migrations folder exactly the folders the owner confirmed in step 3, and no other.
The 14 new folders stay. Write the deleted folders into the report.

## Step 12. Commit and push. The owner's yes.

Show the owner the complete list of files, and say:

"From this commit on, Hasura installs the Board by itself in every reality of every environment that
deploys it. On INT the install blocks writes to the source tables of each reality for about 30 seconds
while its flat table is built."

The commit holds exactly:

- the 14 new migration folders;
- the deletion of the earlier Board folders;
- `docs/board/`;
- the timer file, the lines that start it, and the switch with the value false for every reality;
- the folder `board-kit/`, without `board-kit/rendered/`.

It does not hold: `board-kit/rendered/`, `board-kit-previous/`, the two .docx files, `unpack.mjs`.

After the yes, commit and push the way this repository does it, or let the owner do it if the owner says
so. Write the commit id into the report.

Then wait for the deploy to INT. Ask the owner how you see that the new Hasura container runs, if you do
not know it.

- The new Hasura container runs: go on with step 13.
- It does not start: copy the lines of its log that name a migration into the report. Look the error up
  in the first table of `docs/board/06-problems.md` and do only what the table says. If the error is
  `schema "board" already exists`, the earlier container restarted in between and installed the earlier
  Board again: tell the owner, and with the owner's yes do step 10 once more from a checkout of the
  commit before this one, which still holds the earlier folders. For any error the table does not list:
  STOP.

## Step 13. Check the install

1. Run `hasura migrate status --database-name <hasuraDatabase>` and copy the output. All 14 Board
   versions must show as present in the source and applied to the database.
2. Run `docs/board/checks/02-after-install.sql` and copy the three results. Every row of the first result
   must show `ok = true`. Read the second and third result with `docs/board/02-checks.md`. The timer is
   still off, so queue rows that wait are expected here.
3. If the Hasura log shows how long each Board migration took, copy those lines into the report.

Anything else: STOP.

Then ask the owner: "The install passed its checks. Shall I test the removal on INT now? It removes the
Board with the 14 `down.sql` files and installs it again, which blocks source writes for about 30 seconds
once more. It is the only proof that the removal works." Only on a yes:

1. Do step 2 and step 3 of `docs/board/04-remove.md` exactly as written there. The timer is off already.
2. Run `hasura migrate status --database-name <hasuraDatabase>`. Exactly the 14 Board versions may show
   as not applied. If any other migration shows as not applied: STOP, and do not run point 3.
3. Run `hasura migrate apply --database-name <hasuraDatabase>`. It applies the 14 again. Copy the output.
4. Repeat points 1 and 2 from the top of this step.

Write into the report whether the test was run, and every output.

## Step 14. Turn the maintenance timer on. The owner's yes.

1. Set the switch of this one reality to true for INT only, in the place answer 6 of step 4 names. Show
   the owner the difference, and after the yes commit and push as in step 12. Finish this step for one
   reality before you turn on the next.
2. After the deploy, run the second query of `docs/board/checks/02-after-install.sql` (the queue) twice,
   one minute apart, and copy both results. The queue is empty, or its `oldest_queued_at` is newer in the
   second result.
3. Ask the owner how to read the log of the replicator on INT, if you do not know it. Search it for
   `board maintenance failed`. There must be no such line since the deploy.

A queue that does not move, or such a log line: copy it into the report, look it up in the second table
of `docs/board/06-problems.md`, and STOP.

## Step 15. Clean up

Ask the owner: "May I delete `board-kit-previous/`, `board-kit/rendered/`, `unpack.mjs` and the two .docx
files from my working folder? None of them is in a commit." Delete only on a yes.

# Part D. Report

## Step 16. Write the report

Write `docs/board/install-report.md` with exactly these sections. Start it at step 2 and keep it current;
do not write it from memory at the end.

1. **Summary.** The date, the INT database, the commit ids, and one line: installed and checked, or
   stopped at step N.
2. **Names.** The hits and the complete difference of step 2, and the three values added in steps 3 and 4.
3. **Earlier Board migrations.** The table, the status output and the metadata hits of step 3.
4. **Render report.** The content of `RENDER_REPORT.md`, and the result of the search of step 5.
5. **Check before the install.** Both results, from step 6 and from step 10.
6. **Maintenance timer.** The files changed in the replicator, the outputs of step 8, the owner's approval.
7. **Removal of the earlier Board.** The way taken in step 10 and why, every command with its complete
   output, and the query results.
8. **Deploy.** What step 12 showed: the commit, when the Hasura container ran, any log lines.
9. **Check after the install.** The outputs of step 13, and of the removal test if it was run.
10. **Timer on.** The two queue results and the log search of step 14.
11. **Questions and answers.** Every question in its five parts and the owner's answer word for word.
12. **Stops, retries and deviations.** Every STOP, every retry, and everything you did that these
    instructions do not describe word for word, with the reason. If there were none, write "none".
13. **Files.** Every file you created, changed or deleted in the repository.
14. **Open points.** Everything the owner still has to decide or do. Always include: which other
    environments still have to have an earlier Board undone before they receive the commit, and that the
    timer switches are on for INT only.

Write only what you ran and saw. If you did not run a step, write "not run" and why. Do not summarize an
output that these instructions tell you to copy. Do not write that something works without the output
that shows it.

After the owner has read the report, commit it with the owner's yes.

## Not part of this task

Do not add Hasura metadata for the Board tables. Do not change the replicator beyond step 8. Do not install
anything in another environment. Do not change how the replicator fills the source tables. Later work on the Board
follows the documents in `docs/board/`: `03-change-a-migration.md` for a change, `04-remove.md` for a
removal, `06-problems.md` when something fails. Each is done only when the owner asks for it.
