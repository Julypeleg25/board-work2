# Problems and what to do

## During an install or a deploy

| What you see | What it means | What to do |
|---|---|---|
| The new Hasura container does not start; its log names a Board migration and `canceling statement due to lock timeout` | A source transaction held a table for more than 30 seconds while the migration needed it. The migration was rolled back as a whole. The previous containers keep serving. | Nothing. The next container start tries the same migration again. If it repeats, deploy at a time without a long source transaction. |
| The log names `board_schema` and `schema "board" already exists` | The database has a schema `board` that these migrations did not create. | Remove it first (`04-remove.md`, or the removal of an earlier install). `checks/01-before-install.sql` reports this before a deploy. |
| The log names `board_initial_build` and `board initial build failed: N eagles and M flat rows` | The build wrote a different number of flat rows than the source has rows. Nothing was kept. | Do not retry. Report the two numbers; this is an error in the Board SQL or in the names file. |
| The log names another Board migration and another error | The migration was rolled back as a whole. Migrations before it stay applied. | Copy the complete error. Do not edit the migration folder. Fix the template or the names file, render again, and for a migration that is already applied follow `03-change-a-migration.md`. |
| `hasura migrate status` shows a Board version as present in the database and not in the source | The folder was deleted or renamed without undoing the migration. | Restore the folder as it was applied, then undo it properly (`04-remove.md`). |
| A changed migration folder was deployed and nothing changed in the database | The old version was not undone in this environment, so Hasura skipped the folder. | Follow `03-change-a-migration.md` for this environment. |

## While the Board runs

| What you see | What it means | What to do |
|---|---|---|
| The queue grows and `oldest_queued_at` does not move | Nothing drains the queue. | Check that `@@TIMER_SWITCH@@` is `true` and look for `board maintenance failed` in the log of the replicator. `SELECT board.sync_queued_eagles(500)` by hand drains 500 rows and shows the error, if there is one. |
| `board maintenance failed` with `permission denied for schema board` or `for function` | The database user of the replicator cannot run the Board functions. | That user must be the user Hasura uses, or a member of that role. |
| Queue rows with `sync_failed`, and a warning in the database log that begins with `board: sync of` | Writing flat rows inside a source transaction raised an error. The source transaction was not affected and the rows were queued. | Read the error in the warning. `out of shared memory` means one transaction held more Board locks than the lock table has room for: see the next row. Any other error: report it with the warning text. |
| `out of shared memory` in a warning that begins with `board:` | Each flat row written inside a source transaction holds one lock until that transaction ends. A very large transaction of many small statements can fill the lock table (`max_locks_per_transaction` times the connection limit, shared by all sessions). | The rows were queued and the drain writes them, so no data is lost. If it repeats, raise `max_locks_per_transaction` (needs a database restart), or lower `board.inline_limit` so that more statements go to the queue. |
| Queue rows with `failing_rows` above 0, and a warning that begins with `board: queued eagle` | The drain could not write the flat row of that id. It is tried again with a growing delay, up to 5 minutes. | Read the error in the warning and report it. The other rows are not held up. |
| The change log has rows much older than one day | The cleanup is not running. | Same as the first row. `SELECT board.delete_expired_change_log_rows(10000)` by hand deletes 10,000 rows. |
| The flat row count differs from the source row count while the queue is empty, or a flat row shows an old value | A source change did not reach the flat row. | `CALL board.rebuild()` computes every flat row again and writes those that differ. Run it outside a transaction. Then report what was wrong: with all triggers in place this must not happen. |
| A source table was replaced, or its triggers were dropped | Changes to that table no longer reach the Board. `checks/02-after-install.sql` shows fewer than @@TRIGGERS@@ triggers. | Undo and apply `board_source_triggers` again (`03-change-a-migration.md`), then `CALL board.rebuild()`. |
| A source write became slow | The trigger of that table does work inside the source transaction: up to 200 flat rows per statement. | Compare the write with the triggers disabled only on a test database. On a running environment, lower `board.inline_limit`; with 0 every change goes to the queue and the trigger only inserts ids. |

## What is never done

- No edit of the SQL in a migration folder.
- No `DROP` or `ALTER` of a Board object by hand. Objects are removed by the `down.sql` of their migration.
- No `TRUNCATE` and no `DELETE` on `board.eagle_sync_queue`: a deleted queue row is a flat row that stays
  out of date.
- No disabling of a Board trigger on a running environment: every source change made meanwhile is lost for
  the Board until a rebuild.
