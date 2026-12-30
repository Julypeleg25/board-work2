# Remove the Board from an environment

A full removal undoes the @@COUNT@@ migrations, newest first. Afterwards the database has no schema `board`,
no Board trigger and no index the Board created. No source row is changed.

## The steps

### 1. Turn the maintenance timer off

Set `@@TIMER_SWITCH@@` to not `true` for the replicator in this environment and deploy that. The drain
function is dropped during the removal; a timer that is still on logs an error every few seconds.

### 2. Undo the migrations, newest first

One command per version, in exactly this order:

@@DOWN_COMMANDS@@

Add this repository's usual Hasura CLI options for the environment. Each command is one transaction. A
command that fails changes nothing; run the same command again. The error
`canceling statement due to lock timeout` means a source transaction held a table for more than 30 seconds:
wait for it to end and run the command again.

What each one removes:

| Migration undone | Removes |
|---|---|
| `board_finish_build` | The indexes of the flat table |
| `board_initial_build` | The rows of the flat table |
| `board_maintenance` | The rebuild procedure and the change-log cleanup function |
| `board_source_triggers` | The @@TRIGGERS@@ triggers on the source tables. From here on, source writes do not touch the Board. Needs a short exclusive lock on each source table. |
| The three trigger-function migrations | The trigger functions |
| `board_source_lookups` | The lookup functions |
| `board_sync_queue` | The queue functions, the drain among them |
| `board_row_sync` | The functions that compute a flat row |
| `board_source_indexes` | The indexes the Board created on source tables, recognized by the name `board_<table>_<column>` and the comment `board source index`. Indexes that existed before stay. |
| `board_indexes` | The indexes of the change log and the queue |
| `board_tables` | The flat table, the change log and the queue, with their rows |
| `board_schema` | The schema |

### 3. Check that nothing is left

```sql
SELECT to_regnamespace('board');
SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'board\_%';
SELECT count(*) FROM pg_class WHERE obj_description(oid, 'pg_class') = 'board source index';
```

Expected: `NULL`, `0`, `0`. And `hasura migrate status --database-name @@HASURA_DATABASE@@` shows the
@@COUNT@@ Board versions as not applied to the database.

### 4. Decide what happens to the folders

Hasura applies every folder it has not recorded at its next container start.

- The Board is to stay out: delete the @@COUNT@@ folders from the Hasura migrations folder and deploy that
  commit. Until it is deployed, a Hasura container that restarts installs the Board again.
- The Board is to be installed again, changed or not: leave or replace the folders and follow
  `01-install.md` from step 2.
