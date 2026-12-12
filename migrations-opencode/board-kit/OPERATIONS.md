# Board operations

How to start the Board, look at it, drain its queue, clean its change log, rebuild it, remove it, and start again
from zero. Every operation is a script that `render.mjs` wrote into `rendered/operations/` with the actual names of
this install. Run the scripts as they are.

The rules of `INSTRUCTIONS.md` apply here without exception: never write or edit SQL, never guess, never change or
leave out anything silently, STOP means stop and ask as "How to ask" describes, work only on the database the
owner named.

## Before any operation

1. **Which database.** The owner tells you which database an operation is for. If the owner did not say: STOP and
   ask. Never assume it is the same database as last time.
2. **How you run SQL.** Use the same database user that Hasura uses. The scripts marked *autocommit* below must
   run with each statement as its own transaction, and not inside `BEGIN ... COMMIT`. `psql` without `-1` does
   that. If you are not sure how your client behaves: STOP and ask the owner which client to use. Do not run
   these scripts as Hasura migrations.
3. **The log.** Write every operation into `docs/board-operations-log.md`: the date and time, the database, the
   script, the complete output, and who asked for it. Append; never rewrite earlier entries.
4. **The scripts must match the install.** `rendered/operations/` must come from the same `names.json` and the
   same kit as the migrations that are applied. If `names.json` or the kit changed since the install: STOP and ask.

## 1. Start

"Start" is the install. Follow `INSTRUCTIONS.md`, steps 1 to 12, in order.

What is true once step 10 has passed:

- The flat table holds one row for every row of the main source table.
- Every write to a source table updates the flat rows and the change log inside the same transaction, through the
  triggers. Nothing needs to be switched on.
- A write that touches more than 200 rows of the main entity at once, or meets a row that another transaction is
  syncing, puts its rows into the queue instead. They reach the flat table only when the queue is drained
  (section 3).

Two jobs must run for as long as the Board is installed. **Nothing in this kit starts them, and you do not start
them or build them.** Tell the owner, in the report of step 12, that both are still open:

| Job | The statement it runs | How often, in the reference service |
|---|---|---|
| Queue drain | the statement of `02-drain-queue.sql` | every 5 seconds; again at once while it returns 500, up to 20 runs in a row |
| Change-log cleanup | the statement of `04-clean-change-log.sql` | once an hour; again after one second while it returns 10000 |

Until the owner has such jobs, the queue and the change log are drained only when somebody runs sections 3 and 4
by hand. Run section 2 after the install and write the result into the report, so the owner sees the starting
state.

## 2. Look at the state

Script: `01-status.sql`. Read-only. Run it before and after every other operation and copy the full output into
the log.

Healthy means all of these:

- result 1: `triggers_not_always` = 0, `trigger_problems` = 0, `index_problems` = 0, the two row counts are
  equal, `initial_build_completed_at` is a time;
- result 2: `queue_rows` = 0, or a small number that goes down when you run it again;
- results 4: both empty;
- result 5: `0` and `0`.

If anything else is shown: copy the output into the log and STOP. Do not try to repair it with another operation
unless the owner tells you which one.

## 3. Drain the queue

Script: `02-drain-queue.sql`, *autocommit*. It holds one statement.

1. Run section 2 and note `queue_rows`.
2. Run the statement. It returns the number of queue rows it handled.
3. Run it again until it returns `0`. Write down every returned number. If it has not returned `0` after 200
   runs: STOP and report the numbers.
4. Run `03-queue-after-drain.sql`. `remaining_rows` must be `0`.
5. If rows remain, they failed and wait for their next attempt, at the time shown as `next_retry_at` (at most
   five minutes later). Wait until that time, run steps 2 to 4 once more. If rows still remain: copy both results
   of `03-queue-after-drain.sql` into the log and STOP. Do not delete queue rows. Do not edit the queue table.
6. Run section 2 again.

An error from the statement itself: copy it into the log and STOP.

## 4. Clean the change log

Script: `04-clean-change-log.sql`, *autocommit*. It deletes change-log rows older than one day, at most 10000 per
run. Readers of the change log are told through the cleanup marker, so this is safe while the service runs.

1. Run section 2 and note `change_log_rows`.
2. Run the statement again and again until it returns `0`. Write down every returned number. If it has not
   returned `0` after 500 runs: STOP and report the numbers.
3. Run section 2 again.

Do not delete from the change log in any other way. Do not truncate it.

## 5. Rebuild the flat rows

Use it when the owner asks for it, or when section 2 shows rows missing or left over. It recomputes every flat row
from the source tables and writes only the ones that differ. It keeps the Board installed, and source writes
continue while it runs.

Script: `05-rebuild.sql`, *autocommit*, and it must be the only statement of its run.

1. Tell the owner before you start: on a large table it runs for a long time, and it prints its progress.
2. Run section 2.
3. Run the script. The last notice is `board.rebuild: N rows changed`. Copy all notices into the log.
4. The error `invalid transaction termination` means your client ran it inside a transaction. Nothing was
   changed. STOP and ask the owner which client to use.
5. Run section 3 (drain), then section 2.

To only count the rows that differ, without changing anything, run `06-count-stale-rows.sql` (same conditions,
about the same cost). Expected with an empty queue: `0`. Any other number: copy it into the log and STOP.

**After a source table was replaced** by a new table of the same name, the new table has no triggers. Do not use
`05-rebuild.sql` for that; run `07-restore-after-source-replacement.sql` (same conditions). Then run section 2.

## 6. Remove everything

This removes the Board completely: its triggers on the source tables, the source indexes it created, and the
`board` schema with the flat table, the change log and the queue. No source row is touched. Everything the Board
held is derived from the source tables and is rebuilt by a new install.

Do it only on the owner's written request. Quote the request in the log.

1. Run section 2 and copy the output into the log.
2. Roll back the 16 migrations, highest number first, one at a time, exactly as step 11 of `INSTRUCTIONS.md`
   describes, with the command the owner confirmed in step 7. Use the `down.sql` files that are in the Hasura
   migrations folder now. Do not replace them with newly rendered ones first.
3. A rollback that fails is rolled back as a whole by the database. Do not continue with the next one. Do not
   retry, except once for `canceling statement due to lock timeout` after a minute. STOP and report.
4. Run the three queries of step 11 point 2. Expected: `NULL`, `0`, `0`. Anything else: STOP.
5. Leave the 16 migration folders where they are unless the owner tells you to delete them. Write into the log
   whether you deleted them.

## 7. Start again from zero

"From zero" means: remove everything, then install again. Use it when the owner asks for it, when `names.json`
changed, or when the owner gave you a newer kit.

1. Do section 6 completely, with the migration folders and `down.sql` files of the install that is applied now.
2. Ask the owner which of these applies, and do not choose yourself:
   - **Same kit, same names.** Keep the 16 folders. Apply them again as step 9 of `INSTRUCTIONS.md` describes,
     then do steps 10 and 12.
   - **New kit or changed names.** Delete the 16 old folders from the Hasura migrations folder (only after
     section 6 point 4 gave `NULL`, `0`, `0`), then follow `INSTRUCTIONS.md` from step 1 with the new kit,
     including the owner review of step 3. Write into the log the names of the folders you deleted.
3. Run section 2 and copy the output into the log.

Never apply a newer kit on top of an installed Board. Never edit a migration that is applied.

## 8. Emergency removal

Only when section 6 cannot finish (a `down.sql` fails and the owner cannot resolve it), and only after the owner
agreed in writing to this exact step. Quote the agreement in the log.

Script: `90-emergency-drop.sql`. It runs in one transaction and prints one notice for every trigger and index it
drops.

1. Run the script. The last notice must be `BOARD DROPPED`, and the three results after it must be `NULL`, `0`,
   `0`. Copy the complete output into the log. Anything else: STOP.
2. Hasura still records some of the 16 migrations as applied. Do not guess how to correct that. Show the owner
   the output of the migration status command of this repository (the standard form is
   `hasura migrate status --database-name <DATABASE>`) and ask for the exact command to mark each of the 16 as
   not applied without executing it. Run only the command the owner gives you, once per migration, highest
   number first, and copy each output into the log.
3. Show the migration status again. All 16 must be shown as not applied in the database. Anything else: STOP.
4. Continue with section 7 point 2.

## What you never do

- Never delete, update or truncate rows of the flat table, the queue, the change log or any other Board table by
  hand.
- Never disable, drop or re-create a Board trigger or index by hand.
- Never run an operation on a database the owner did not name for it.
- Never repeat an operation that failed, beyond what its section allows.
