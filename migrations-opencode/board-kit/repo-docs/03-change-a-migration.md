# Change a Board migration

A Board migration is changed by down and up: the applied migration is undone with its `down.sql`, the folder
is replaced by the changed one, and it is applied again. A person does this with the Hasura CLI. Hasura
does not do it by itself: at container start it applies only migrations it has not recorded, and a
recorded migration is skipped even when its files changed.

## The rule that must not be broken

A changed folder is never deployed to an environment in which the old version of that migration is still
applied. Hasura would skip the changed folder there without an error, and that environment would keep the
old SQL while the others have the new.

## The steps

1. Change the template in `board-kit/templates/<migration>/`: `up.sql`, and `down.sql` so that it still
   drops exactly what `up.sql` creates. Never edit a rendered folder.
2. Render again with the same names file, so the version numbers stay the same:

   ```
   node render.mjs names.json rendered
   ```

3. Find the changed migration in the table below. Turn the maintenance timer off if the table says so.
4. In the environment, undo the migrations the table lists, newest first, one command per version:

   ```
   hasura migrate apply --version <VERSION> --type down --database-name @@HASURA_DATABASE@@
   ```

5. Replace the changed folders in the Hasura migrations folder with the newly rendered ones.
6. Apply the undone migrations again from this checkout, oldest first, one command per version:

   ```
   hasura migrate apply --version <VERSION> --type up --database-name @@HASURA_DATABASE@@
   ```

   Do steps 4 to 6 without a pause: the table says what does not work in between.
7. Do what the last column of the table says, then run `checks/02-after-install.sql`, then turn the timer
   on again if it was turned off.
8. Commit and deploy the changed folders. Hasura finds them recorded and skips them.
9. Repeat steps 3 to 7 in every other environment before the commit is deployed there.

## What has to be undone for a change

| Changed migration | Undo, newest first | Timer off | Between down and up | After the up |
|---|---|---|---|---|
| `board_entity_trigger_functions`, `board_membership_trigger_functions`, `board_notification_trigger_functions` | `board_source_triggers`, then the changed one | no | Source changes do not reach the Board | `CALL board.rebuild()` |
| `board_source_triggers` | only itself | no | Source changes do not reach the Board | `CALL board.rebuild()` |
| `board_source_lookups` | `board_source_triggers`, then itself | no | Source changes do not reach the Board | `CALL board.rebuild()` |
| `board_sync_queue` | `board_source_triggers`, then itself | yes | Source changes do not reach the Board | `CALL board.rebuild()` |
| `board_row_sync` | only itself | yes | Source changes are queued with `sync_failed` | Nothing: the drain writes the queued rows |
| `board_maintenance` | only itself | yes | No cleanup, no rebuild | Nothing |
| `board_source_indexes` | only itself | no | Lookups in source tables are slow | Nothing |
| `board_indexes`, `board_finish_build` | only itself | no | Reads of the Board tables are slow | Nothing |
| `board_schema`, `board_tables`, `board_initial_build` | everything | yes | There is no Board | This is a full removal and a new install: `04-remove.md`, then `01-install.md` |

Why `board_source_triggers` is undone first in four of the rows: a trigger calls its trigger function, and
that calls the lookup and queue functions. If one of them is missing while the trigger exists, the source
write itself fails. Without the trigger the source write succeeds and only the Board misses the change,
which the rebuild repairs.

A change to the columns of the flat table is always the last row: the functions and the indexes are built
on the table, and every flat row has to be computed again.
