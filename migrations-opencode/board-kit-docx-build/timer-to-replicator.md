# Board: move the maintenance timer from the existing service to the replicator

> **Do not carry out this task.** The owner decided on 2026-12-30 that the two jobs (the queue drain and the
> change-log cleanup) run in the database service, `packages/eagles-db` (`docs/03-eagles-db.md` section 5), and
> not in the replicator. This file is kept only as a record.

The Board needs two database functions called for as long as it is installed: the queue drain every 5 seconds and the change-log cleanup every hour. Both write to the database. Today the existing service calls them. The existing service is connected to a read replica, where nothing can be written, so every call fails. The replicator writes the source tables, so it is connected to the primary database of every reality. From now on the replicator calls the two functions, and the existing service does not.

Your work: remove the timer from the existing service, add it to the replicator with one timer for each reality, check it on INT, and report. No SQL is written and no migration is changed.

Read this whole file before you do anything. Do the steps in order. Do not skip a step.

## Words

- "The existing service": the service that today holds the file `board-maintenance.ts` and starts the timer.
- "The replicator": the program that writes the source tables. Its main file has a function `init()` that starts the replicators, the health server and the replication monitors.
- "A reality": one of the separate databases the replicator writes to. Each reality has its own database and its own Hasura. The replicator's code names them `'0'`, `'1'` and `'2'`.
- "The timer file": the file `board-maintenance.ts`. It exports `startBoardMaintenance`.
- "The switch": the true-or-false configuration value that decides whether the timer is started.
- "The owner": the person who gave you this task.

## Rules

1. Never write or edit SQL. Never run a command that changes a database. The only SQL you run is the SQL of this file, and all of it only reads.
2. Only the INT databases. Never run anything against another environment.
3. The names this repository uses are correct: tables, columns, schemas, functions, files, configuration keys. Never rename, correct or "improve" one. If a name does not match what this file expects, you report it and ask; you do not change it.
4. Never guess anything. Not a name, not a file, not a command, not a configuration key, not which line belongs to the timer, not what an unclear result means. When you do not know: STOP and ask (see "How to ask").
5. Nothing happens silently. Every retry, every step you did not run, every difference from what a step expects, and every answer of the owner goes into the report, with the reason.
6. Never change the content of the timer file. It is moved as it is.
7. In the existing service you remove only what step 4 names. In the replicator you add only what step 5 names. No refactoring, no renaming, no new dependency, no formatting of lines you did not have to touch.
8. Never write a password, a token, a host name or a connection string into the report, into a question or into a commit. Name a database user by what it is for ("the replicator's user for reality 0"), unless a query of this file needs the name; then it appears only in that query.
9. The owner's yes comes first. Before every commit and every push you show the owner the complete difference and the list of files, and wait for a yes. A yes covers only what you showed.
10. When a step says STOP, stop. Write what happened into the report, ask the owner as "How to ask" describes, and wait. Do not try another way. Do not continue with a later step meanwhile.
11. Any error, warning or result that this file does not describe is a STOP. So is any instruction here that you find unclear or that does not fit what you see.

## How to ask

Every question to the owner has these five parts, in full.

1. Step: the step of this file you are at.
2. What you needed: the name, the file, the line, or the result.
3. What you found: the exact command, search or query you ran and its complete output, copied, not summarized.
4. The question: one question that the owner can answer with a name, a value, or yes or no. If there are several candidates, list every one and say what speaks for and against each. Do not present one as decided.
5. What you will do with each possible answer.

Write every question and the owner's answer, word for word, into section 9 of the report. Act only on the answer. If the answer is unclear, ask again.

## The steps at a glance

- Step 1 to 3: you only read. Nothing changes.
- Step 4 and 5: files of the repository change. Nothing is committed.
- Step 6: the documents. Step 7: the owner's yes, commit and push, with the switch off everywhere.
- Step 8: the switch is turned on for INT, one reality at a time.
- Step 9: the report.

## Step 1. Find the timer in the existing service

This step only reads.

1. Search the whole repository for each of these texts and copy every hit (file, line number, the line) into the report: `startBoardMaintenance`, `stopBoardMaintenance`, `board-maintenance`, `board maintenance failed`.
2. If the repository has `board-kit/names.json`, read the values of `maintenanceTimerFile` and `maintenanceTimerSwitch` in it. If it has `docs/board/install-report.md`, read its section "Maintenance timer". Search the whole repository for the switch name and copy every hit into the report.
3. From the hits, write this table into the report. Every row names the file and the lines.

```
What                                                        File and lines
The timer file
The import of startBoardMaintenance
The line that starts the timer, with the condition around it
The call of stopBoardMaintenance at shutdown
Where the switch is read from the configuration
Where the switch has a value, one row for each environment file
```

4. Open the timer file. It must have the shape below. The schema name and the two function names inside the two statements are the names of this repository; they may differ from the ones shown here and they are correct. Everything else must be the same.

```
import type { Knex } from 'knex';

const JOBS = [
  { statement: 'SELECT board.sync_queued_eagles(?) AS handled_rows', batchRows: 500, intervalMs: 5_000 },
  { statement: 'SELECT board.delete_expired_change_log_rows(?) AS handled_rows', batchRows: 10_000, intervalMs: 3_600_000 },
];

export function startBoardMaintenance(database: Knex, reportError: (message: string, error: unknown) => void): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let isStopped = false;

  for (const { statement, batchRows, intervalMs } of JOBS) {
    const run = async (): Promise<void> => {
      try {
        let handledRows = batchRows;
        while (handledRows >= batchRows && !isStopped) {
          const result = await database.raw(statement, [batchRows]);
          handledRows = Number(result.rows[0].handled_rows);
        }
      } catch (error) {
        reportError(`board maintenance failed: ${statement}`, error);
      }
      if (!isStopped) timers.set(statement, setTimeout(run, intervalMs));
    };
    void run();
  }

  return () => {
    isStopped = true;
    for (const timer of timers.values()) clearTimeout(timer);
  };
}
```

5. Copy the two statements of the timer file, exactly as they are in the file, into the report. Later steps call them "the drain statement" (the first) and "the cleanup statement" (the second), and the names in them "the Board schema", "the drain function" and "the cleanup function".

STOP and ask in each of these cases:

- There is no timer file, or more than one.
- The timer file differs from the shape above in anything but the schema name, the two function names and comments. Show the owner every different line.
- You cannot find the line that starts the timer, or there is more than one.
- You are not sure whether a line belongs to the timer.
- The timer is started somewhere other than the existing service.

## Step 2. Look at the replicator. STOP for the owner.

This step only reads. Find the answers below in the replicator's code, then ask the owner all eight in one message. For each one say what you found and where; the owner confirms or corrects.

1. "Is this the main file of the replicator, and is this its `init()` function?" Quote the function.
2. "Which realities does the replicator serve, and which object is the Knex connection to each reality's database?" In the main file look for a function that returns one Knex connection for a reality (it has a `switch` on the reality with the cases `'0'`, `'1'`, `'2'`). Quote it, and the code that creates the connections, without any value of the configuration.
3. "Does each of these Knex connections point to the primary database of its reality, the one the replicator writes the source tables to?"
4. "Is the replicator written in TypeScript, is `knex` already one of its dependencies, and is its code in the same package as the existing service or in another one?" Quote the dependency line.
5. "In which folder of the replicator shall `board-maintenance.ts` be placed?"
6. "How does the replicator read a configuration value for one reality? I propose one true-or-false switch for each reality, next to that reality's database settings, named `boardMaintenanceEnabled`. Is the name and the place right, and in which files are its values for each environment set?" Quote how an existing value of one reality is read, without its value.
7. "With which call does the replicator write an error with its error object to its log?" Quote one existing call.
8. "Does the replicator have code that runs when the program shuts down (a handler for a termination signal, or a stop function)?" Quote it, or say that you found none and list what you searched for.

After the answers:

- If the replicator is not TypeScript, or `knex` is not one of its dependencies, or it has no Knex connection for each reality: STOP. The timer file does not fit as it is; the owner decides.
- If the answer to question 3 is not a clear yes for every reality: STOP.

## Step 3. Check each reality on INT

This step only reads. Ask the owner how to run a query on the INT database of each reality with the database user the replicator connects with, if you do not know it. Ask the owner for the name of the database user that Hasura uses on INT for each reality.

For each reality, run this one query. Replace `BOARD_SCHEMA`, `DRAIN_FUNCTION` and `CLEANUP_FUNCTION` with the names of step 1, and `HASURA_USER` with the Hasura user of that reality. Change nothing else.

```
SELECT pg_is_in_recovery() AS is_replica,
       to_regprocedure('BOARD_SCHEMA.DRAIN_FUNCTION(integer)') IS NOT NULL AS has_drain_function,
       to_regprocedure('BOARD_SCHEMA.CLEANUP_FUNCTION(integer, interval)') IS NOT NULL AS has_cleanup_function,
       pg_has_role(current_user, 'HASURA_USER', 'USAGE') AS may_use_board;
```

Copy the result of each reality into the report, with the reality next to it. Expected: `f`, `t`, `t`, `t`.

- `is_replica` is `t`: STOP. This connection cannot write. Tell the owner which reality.
- `has_drain_function` or `has_cleanup_function` is `f`: the Board is not installed in this reality on INT. Do not STOP. Write it into the report and tell the owner in step 7. The switch of this reality stays false, and step 8 leaves this reality out.
- `may_use_board` is `f`: STOP and tell the owner: "The replicator's database user for reality N cannot use the Board schema. The timer would fail with permission denied. The user must be the one Hasura uses or a member of that role." You do not grant anything.

Then, for each reality where the Board is installed, run the second query of `docs/board/checks/02-after-install.sql` (its comment begins with "The queue") and copy the result into the report. It shows how much waits today, by reason. Later steps call it "the queue query". If that file is not in the repository: ask the owner for the queue query. Do not write one yourself.

## Step 4. Remove the timer from the existing service

Remove exactly the rows of the table of step 1, and nothing else:

1. The line that starts the timer. If the condition around it holds nothing but that line, remove the condition too.
2. The call of `stopBoardMaintenance` at shutdown.
3. The import of `startBoardMaintenance`.
4. The switch: where it is read, where it is declared or typed, and its value in every environment file.
5. Do not delete the timer file yet. Step 5 moves it.

If a removal leaves something unused that existed only for the timer (a variable, an import, an empty block): remove that too, and list each such line for the owner in step 7. If you are not sure that it existed only for the timer: STOP and ask.

Then run the type check, the build and the tests of the existing service with the commands the repository uses for them. If you do not know them: ask. A failure: STOP.

Search the existing service again for the four texts of step 1 and for the switch name. There must be no hit except the timer file itself. Copy the search result into the report.

## Step 5. Add the timer to the replicator

1. Move the timer file to the folder of answer 5 of step 2. Its content must not change by one character. Compare the two before you delete the old one. If the replicator is in another package than the existing service, this is a copy followed by deleting the old file.
2. Add the switch for each reality, in the way answer 6 of step 2 describes, with the value false for every reality in every environment, INT included. It is turned on in step 8.
3. In the replicator's main file, import `startBoardMaintenance` from the timer file.
4. In `init()`, add the lines below after the first log line and before the `await Promise.all(`. They must come before the `await`, because the replicators may run for as long as the program runs.

If the replicator has no shutdown code (answer 8 of step 2), add exactly this:

```
for (const reality of REALITIES) {
  if (SWITCH_OF(reality)) {
    startBoardMaintenance(KNEX_OF(reality), (message, error) => LOG_ERROR(`${message} (reality ${reality})`, error));
  }
}
```

If the replicator has shutdown code, add this instead, and in the shutdown code, before the database connections are closed, add `stopBoardMaintenance.forEach((stop) => stop());`. Put the constant where both places can reach it.

```
const stopBoardMaintenance = REALITIES
  .filter((reality) => SWITCH_OF(reality))
  .map((reality) => startBoardMaintenance(KNEX_OF(reality), (message, error) => LOG_ERROR(`${message} (reality ${reality})`, error)));
```

What the placeholders stand for:

- `REALITIES`: the list of realities of answer 2 of step 2. If the main file already has such a list as a constant, use it. If not, write the list here as the code writes realities elsewhere, for example `['0', '1', '2']`.
- `SWITCH_OF(reality)`: how the switch of one reality is read (answer 6).
- `KNEX_OF(reality)`: the Knex connection of one reality (answer 2), obtained the way the main file already obtains it.
- `LOG_ERROR(...)`: the call of answer 7, written the way the replicator writes it, so that the message and the error object both reach the log.

5. Do not call the two functions from the code that writes the source tables. Do not add shutdown code where there is none. Do not create a new database connection.
6. Run the type check, the build and the tests of the replicator with the commands the repository uses for them. If you do not know them: ask. A failure: STOP.

If any placeholder cannot be filled from the answers of step 2 without a guess: STOP and ask.

## Step 6. The documents

Only if the repository has the folder `docs/board/`.

1. If `board-kit/names.json` has the key `maintenanceTimerFile`, set its value to the new path of the timer file, from the repository root. Change nothing else in that file.
2. Search `docs/board/` for the old path of the timer file and for the words `existing service`. Copy every hit into the report.
3. In every hit that is about the maintenance timer, replace the old path with the new path and the words `the existing service` with `the replicator`. Change nothing else in the line. A hit that is not about the timer: leave it, and list it for the owner.
4. In `docs/board/05-reference.md`, in the section "The maintenance timer", replace the sentence that says the timer runs in every pod of the service with exactly these two sentences: "The replicator starts one timer for each reality, each on that reality's own database connection. Both statements write, so they must run on the primary database; the service that reads the Board is connected to a read replica and cannot run them." If you cannot find that sentence: ask.
5. Wherever a document says to set the switch for "this environment", it now means the switch of one reality in that environment. List these places for the owner in step 7; do not reword them yourself.

## Step 7. Show the owner, then commit and push. STOP for the owner.

Show the owner, in one message:

- the complete difference of every changed file;
- the outputs of the type check, the build and the tests of both programs;
- the results of step 3 for each reality, and which realities have no Board on INT;
- the lists of step 4 (lines removed because they became unused) and step 6 (hits left as they are, places that name the switch);
- this sentence: "This commit removes the timer from the existing service and adds it to the replicator with every switch off. After it is deployed nothing calls the drain or the cleanup until step 8 turns a switch on. Nothing is lost by that: the calls of the existing service fail today."

Wait for the yes. The commit holds exactly: the changed files of the existing service, the timer file at its new place and its removal at the old place, the changed files of the replicator, the configuration files with the switch, and the changed documents. After the yes, commit and push the way this repository does it, or let the owner do it if the owner says so. Write the commit id into the report.

Then wait for the deploy to INT. Ask the owner how you see that the new replicator and the new existing service run, if you do not know it. If either does not start: copy the lines of its log that show the error into the report and STOP.

## Step 8. Turn the timer on for INT, one reality at a time. The owner's yes for each.

For each reality where the Board is installed on INT (step 3), one after the other. Finish one reality completely before you touch the next.

1. Set the switch of this reality to true for INT only. Show the owner the difference, and after the yes commit and push as in step 7.
2. After the deploy, run the queue query of step 3 for this reality twice, one minute apart, and copy both results. Expected: the second result has no rows (the queue is empty), or its `oldest_queued_at` is newer than in the first result.
3. Ask the owner how to read the log of the replicator on INT, if you do not know it. Search it for `board maintenance failed`. There must be no such line since the deploy. Copy the search and its result.
4. A queue that does not move, or such a log line: copy it into the report and STOP. Do not turn on the next reality. If `docs/board/06-problems.md` exists, look the line up in its second table and tell the owner what it says; do only what the owner then tells you.

After the last reality, search the log of the existing service on INT for `board maintenance failed`. There must be no such line since the deploy of step 7. Copy the search and its result.

## Step 9. Write the report

Write `docs/board/timer-move-report.md` (if there is no folder `docs/board/`: ask the owner where) with exactly these sections. Start it at step 1 and keep it current; do not write it from memory at the end.

1. Summary. The date, the commit ids, and one line: moved and checked for realities N, or stopped at step N.
2. The timer in the existing service. The hits, the table and the two statements of step 1.
3. The replicator. What you found for each of the eight questions of step 2.
4. Each reality on INT. The results of both queries of step 3, by reality.
5. What was removed. Every removed line of step 4, the search result, the outputs of the type check, the build and the tests.
6. What was added. Every added line of step 5, the comparison of the timer file before and after the move, the outputs of the type check, the build and the tests.
7. Documents. The hits of step 6 and what was done with each.
8. Timer on. For each reality: the commit id, the two queue results and the log search of step 8. Then the log search of the existing service.
9. Questions and answers. Every question in its five parts and the owner's answer word for word.
10. Stops, retries and deviations. Every STOP, every retry, and everything you did that this file does not describe word for word, with the reason. If there were none, write "none".
11. Files. Every file you created, changed, moved or deleted.
12. Open points. Everything the owner still has to decide or do. Always include: the realities that have no Board on INT, that every switch is off in every environment except INT, and that in each other environment a reality's switch may be turned on only after the Board is installed in that reality there.

Write only what you ran and saw. If you did not run a step, write "not run" and why. Do not summarize an output that this file tells you to copy. Do not write that something works without the output that shows it.

After the owner has read the report, commit it with the owner's yes.

## Not part of this task

Do not change a migration, a trigger or a function. Do not grant a right in the database. Do not change how the replicator fills the source tables. Do not change the existing service or the replicator beyond steps 4 and 5. Do not turn a switch on in another environment. Do not drain the queue by hand.
