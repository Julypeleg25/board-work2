# Changing the board SQL: every operation, check and test

This is the guide for a developer who has to change, add or remove something the Board installs in the
database: a table, a column, a function, a trigger, an index. It says how the SQL gets from a file to a
database, every operation there is, what checks each one, and what to do when one fails.

The design behind it is in `docs/03-board-db-migrations-and-jobs.md` section 4. What the SQL does is in
`docs/02-flat-table-sync-and-triggers.md`.

## 1. The whole way in one picture

```
 packages/board-db                                              each reality's database

 sql/migrations/<number>_<name>/up.sql      applies it
                                down.sql    reverts it
                                                      at start
 sql/migrations.json                                ───────────▶   public.board_db_migrations
   one line for each folder: "up" or "down"                          one row for each applied migration
```

1. **A person writes SQL in a migration folder:** `up.sql` applies the migration, `down.sql` reverts it.
2. **`sql/migrations.json` says which state each folder must be in:** `up` (applied) or `down` (not applied).
3. **At its start the service makes each reality match the file.** It reverts what is applied and must be
   `down`, and applies what is missing and must be `up`. All of it is one transaction for each reality.
4. **The database remembers what is applied** in the table `public.board_db_migrations`, by folder name,
   and how many times.
5. **A migration is applied again only when the file asks for it:** a line may carry `timesApplied`, and a
   number higher than the one the database remembers makes the start revert that migration and apply it
   again (section 6).

There is no other way in. The service has no command, no endpoint and no switch that applies a migration.

## 2. The parts, and who writes each

| Part | Where | Who changes it |
|---|---|---|
| The migrations | `packages/board-db/sql/migrations/<number>_<name>/up.sql`, `down.sql` | A developer. This is the only place board SQL is written. |
| The state of each migration | `packages/board-db/sql/migrations.json` | A developer. Reviewed and deployed like code. One file for every reality. |
| What is applied | `public.board_db_migrations` in each reality's primary database | The service. A person only in the case of section 9. |
| Two settings of the migration transaction | The service's configuration (below) | Whoever deploys the service. |
| The code that applies | `packages/sql-migrations`, and `packages/board-db/src/database/migrations` | Rarely. |

The folders are applied in the order of their names, so each name begins with a number. A new folder gets a
number higher than every existing one.

**The SQL files do not set everything they need.** The service sets two values for the transaction in which
it runs the migrations, and the files rely on them:

| Setting in the transaction | From the variable | Default | Who needs it |
|---|---|---|---|
| `lock_timeout` | `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS` | 30 seconds | Every migration that locks a source table or a board table: it fails after this wait instead of waiting without end. |
| `board.eagles_per_build_chunk` | `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` | 500 | `board_source_triggers`: the eagles its rebuild computes in one statement. Without the setting the migration fails. |

## 3. The rule that decides how a change is made

**The service applies a migration once for each database, by its folder name. It never looks at the SQL of a
migration it has already applied.**

So a changed `up.sql` does nothing in a database that applied the old one. This gives
two cases:

| Has a database outside the tests applied the migration? | How its SQL is changed |
|---|---|
| **No** | Change the files of the migration (section 4). |
| **Yes** | The applied migration is not changed again. The change is a new migration (section 5). |

The repository cannot tell you which case you are in: it depends on whether any environment has run the
service. Find out before you change a file.

## 4. Change SQL that no database has applied yet

1. **Find the migration.** Each object is created in exactly one:

   ```
   git grep -n "board.<name>" -- packages/board-db/sql/migrations
   ```

2. **Change `up.sql`, and `down.sql` so that it still removes exactly what `up.sql` creates.**
3. **Run the checks** of section 10.

The exact steps for each kind of change, with every place that must agree, are the two skills:

| Change | Skill |
|---|---|
| A function, a trigger function, a trigger, an index, a table change | `.opencode/skills/change-board-sql` |
| A new column of `board.eagle_row` (five places must agree) | `.opencode/skills/add-flat-row-column` |

Two more skills change migration files as one of their steps: `add-eagle-detail-field` (the second
comparison of a trigger function) and `add-group-or-sort-option`. Each names the file it changes.

## 5. Add a migration

Needed in two cases: something new that fits no existing migration, or any change after a database has
applied the migrations.

1. Create the folder `packages/board-db/sql/migrations/<number>_<name>/` with `up.sql` and `down.sql`. The
   number is one higher than the last folder's.
2. Add its line at the end of `packages/board-db/sql/migrations.json`:

   ```json
   { "name": "<number>_<name>", "state": "up" }
   ```

3. Change the number of migrations in the three tests that count them (section 11).
4. Deploy the service. Each reality applies the new migration at its start.

**Every such migration follows the four rules below. The exact steps of each kind of change are 5.1 to
5.7.**

1. **It is complete by itself.** Its `up.sql` creates or replaces everything the change needs and brings the
   database to the new state: functions, lists, triggers, indexes and the flat rows. It depends on no other
   migration being applied again.
2. **It never raises `timesApplied`.** That number has one use: the source tables were replaced (6.1).
3. **A function is always written whole.** `CREATE OR REPLACE FUNCTION` with the full body, copied from the
   last migration that holds it, with the change made in it. Find that migration with
   `git grep -n "FUNCTION board.<name>" -- packages/board-db/sql/migrations` and take the highest number.
   The `down.sql` holds the whole previous function.
4. **A change that reads a new source column or table checks for it first.** The first line of the `up.sql`
   reads it, for example `SELECT "newColumn" FROM herd.fox LIMIT 0;`. A release that is deployed before the
   source tables have the column then fails at the migration and changes nothing, instead of creating
   functions that fail later inside a writer's statement.

The line that computes every flat row again, used in several of the steps below, is:

```sql
SELECT board.rebuild_blocking_source_writes(
  current_setting('board.eagles_per_build_chunk')::int, log_changes => true);
```

It runs in the transaction of the migration with source writes waiting, writes only the rows that differ,
and logs a change for each, so open boards follow. Its cost is one full pass over the eagles
(`docs/03-board-db-migrations-and-jobs.md` 4.6).

A list that was replaced after the first install is kept when the source tables are replaced later, and its
triggers are created on the new tables (`board-migrations.integration.spec.ts`). Run the integration tests with the new migration before it is deployed (section 11).

### 5.1 Change a function

For a sync function, a trigger function, a lookup function or a maintenance function whose result for
existing rows does not change.

1. `up.sql`: the whole function with `CREATE OR REPLACE FUNCTION`.
2. `down.sql`: the whole previous function.

**Make sure:**

- The arguments and the return type are the same. A different signature is a new function: the old one
  stays, and every caller must be replaced too.
- The triggers need no change. A trigger calls its function by name and gets the new body.
- If the change makes existing flat rows wrong, it is 5.2: add the line that computes every row again.

### 5.2 Add a column to the flat row, from a source table that already has a trigger

1. `up.sql`, in this order:
   1. The check of rule 4, when the value comes from a new source column.
   2. `ALTER TABLE board.eagle_row ADD COLUMN <name> <type>;` and its `COMMENT ON COLUMN`.
   3. The whole `board.write_eagle_rows`, computing the column. The column is added in five places inside
      it, and a column the board selects by needs three more: the list is in
      `docs/02-flat-table-sync-and-triggers.md` section 10.
   4. The whole `board.changed_fields`, comparing it.
   5. The whole trigger function of the source table, with the source column in its first comparison, so
      that a change of the value syncs the eagle.
   6. The line that computes every flat row again. It gives the existing rows their value.
2. `down.sql`, in the opposite order: the three previous functions whole, then
   `ALTER TABLE board.eagle_row DROP COLUMN <name>;`.
3. `EAGLE_BOARD_ROW_COLUMN` in
   `packages/service/src/eagle-board-row/eagle-board-row.constants.ts` gets the column.

**Make sure:**

- `npm run typecheck` passes. It fails when the table, the sync, `changed_fields` and `EAGLE_BOARD_ROW_COLUMN` do not
  hold the same columns. It reads all the migrations in order, so the new one counts.
- The source table is in the list: `SELECT * FROM board.expected_source_triggers();`. If it is not, the
  change is 5.3.
- The API service is deployed after the database service when it reads the new column
  (`docs/08-change-impact-reference.md` section 1).
- Until the migration commits, source writes wait. Allow for it in the pod's start-up time.
- The integration tests prove the column only for the values the fixture's five eagles have. Add an
  eagle or a value to the fixture when the new column needs a case they do not hold.

### 5.3 Add a trigger: a new source table, or a second trigger on a table

1. `up.sql`, in this order:
   1. The check of rule 4 for the table and the columns the trigger function reads.
   2. The new trigger function (`CREATE FUNCTION board.on_<table>_change()`), with the three steps every
      trigger function has (`docs/02-flat-table-sync-and-triggers.md` 5.1).
   3. When the trigger function or the sync looks rows up in a source table by a column that has no index:
      the whole `board.required_source_indexes()` with the new row, then
      `SELECT board.create_missing_source_indexes();`.
   4. When the flat row is computed from the new table: the steps of 5.2 for the column, and the whole
      `board.rebuild_blocking_source_writes` with the table added to the tables it locks.
   5. The whole `board.expected_source_triggers()` with the new row: schema, table, name prefix, function
      name, argument. A second trigger on a table that already has one needs another name prefix.
   6. `SELECT board.create_missing_source_triggers();`. It creates the three triggers of the new row.
   7. The line that computes every flat row again, when the flat row reads the new table. No change of
      that table reached the Board before this moment.
2. `down.sql`, in the opposite order:
   1. `DROP TRIGGER IF EXISTS <prefix>_after_insert ON <schema>.<table>;` and the same for `_after_update`
      and `_after_delete`.
   2. The whole previous `board.expected_source_triggers()`.
   3. What 5.2 and the previous `board.rebuild_blocking_source_writes` need, when step 4 was done.
   4. The whole previous `board.required_source_indexes()`, and `DROP INDEX IF EXISTS` for an index this
      migration created. Its name is `board_<table>_<column>`, in the schema of the table.
   5. `DROP FUNCTION board.on_<table>_change();`.
3. The trigger count in `board-migrations.integration.spec.ts` rises by three, and the numbers in
   `docs/02-flat-table-sync-and-triggers.md` 5.1 with it.

**Make sure:**

- The list is replaced **before** `board.create_missing_source_triggers()` is called, and the trigger
  function exists before both.
- The list is whole: every row it had, plus the new one. A row left out is a trigger that is not put back
  after the next replacement of the source tables.
- `SELECT count(*) FROM board.missing_source_triggers();` returns 0 after the migration, and so does
  `board.missing_source_indexes()`.
- `timesApplied` is not raised. The migrations `board_source_indexes` and `board_source_triggers` are not
  changed: they read the lists, so after the next replacement they create the new index and trigger too.
- The index is created inside the transaction, so writes to that source table wait while it is built.
- The database user of the service may create a trigger and an index on that table.
- On a new database the first build runs before this migration, and this migration computes every row a
  second time. That is correct, and it costs a second pass only there.

### 5.4 Remove a trigger

1. `up.sql`, in this order:
   1. The three `DROP TRIGGER IF EXISTS <prefix>_after_... ON <schema>.<table>;`.
   2. The whole `board.expected_source_triggers()` without the row.
   3. `DROP FUNCTION` of the trigger function, when no other row of the list names it.
   4. When the flat row no longer reads that table: the sync functions whole, without it, and the line
      that computes every flat row again.
2. `down.sql`: the function again, the whole previous list, `SELECT board.create_missing_source_triggers();`,
   and the line that computes every flat row again when the flat row reads the table.
3. The trigger count in the test falls by three.

**Make sure:**

- The row is removed from the list in the same migration. A trigger that is dropped but still listed is
  reported as missing every minute, and is created again after the next replacement.
- An index the Board created for that trigger's lookup is removed the same way: the whole
  `board.required_source_indexes()` without the row, and `DROP INDEX IF EXISTS`.

### 5.5 Add or remove a source index only

1. Add: the whole `board.required_source_indexes()` with the new row, then
   `SELECT board.create_missing_source_indexes();`. It creates an index only when no valid index already
   serves the lookup.
2. Remove: the whole list without the row, then `DROP INDEX IF EXISTS <schema>.board_<table>_<column>;`.
3. `down.sql`: the opposite.

**Make sure:** writes to the source table wait while the index is built, and the index is on a table the
replicator writes. Ask the owner before adding one.

### 5.6 Drop a column of the flat row

**A drop is the one change that is deployed API service first.** The side that stops reading goes first, so
no query ever names a column that is gone. It is two steps, minutes or days apart, and a step before them
when the column is behind something a client sends.

**Before step 1. The clients stop sending it.** Only when step 1 removes a filter, a sort or group option,
or another GraphQL argument, field or enum value. A client that still sends a removed one gets an error for
its whole request, so every client must be on a version that does not send it before the API service of
step 1 is deployed. The reference client (`packages/client`) and the web package change in the same piece
of work, and `npm run check:api-lists` must pass.

**Step 1. The API service stops reading the column.** No SQL changes.

1. Remove every use of the column in `packages/service/src`: the filter, the sort or group option, its
   entry in `query-dependencies`, and the GraphQL field or argument that exists only for it.
2. Keep the column in `EAGLE_BOARD_ROW_COLUMN`. `npm run typecheck` fails when the constant and the table
   do not hold the same columns, and the table still has it.
3. Deploy the API service.

**Check before step 2:**

- `git grep -n "EAGLE_BOARD_ROW_COLUMN.<NAME>" -- packages/service/src` finds nothing.
- Every running API pod is on the version of step 1.

**Step 2. The database service drops the column.** A new migration (the four rules of this section apply):

1. `up.sql`, in this order:
   1. The whole `board.write_eagle_rows` without the column.
   2. The whole `board.changed_fields` without it.
   3. The whole trigger function of its source table without the source column in its first comparison,
      but only when no other flat column is computed from that source column.
   4. Every other function that names the column, whole, without it
      (`git grep -n "<column>" -- packages/board-db/sql/migrations`). PostgreSQL does not look inside a
      function when a column is dropped: a function that still names it is left as it is and fails when it
      next runs, which can be inside a writer's statement.
   5. `ALTER TABLE board.eagle_row DROP COLUMN <name>;` This also drops an index of the flat table on that
      column, so no `DROP INDEX` is needed. Find such an index, because the `down.sql` must create it again:
      `git grep -n "<column>" -- packages/board-db/sql/migrations/*_board_finish_build`.
2. `down.sql`, in the opposite order: the column and its comment again, the index, the three previous
   functions whole, and the line that computes every flat row again. That line is what fills the column,
   with source writes waiting.
3. Remove the column from `EAGLE_BOARD_ROW_COLUMN`.
4. Deploy the database service.

**Make sure:**

- No rebuild is needed for the drop itself. The other columns do not change.
- When step 2 is late or fails, nothing is broken: the column stays, and nothing reads it.
- Step 1 can be rolled back alone. After step 2 the way back is its `down.sql`, which costs a full pass over
  the eagles.
- Nothing but the API service reads `board.eagle_row`. If that changes, ask its owner
  before step 2.

### 5.7 Rename a column of the flat row

A rename has no order without a gap: for a moment one side has the wrong name. It is one release of both
services, database service first and API service right after. The gap is accepted for up to 10 minutes.

1. `up.sql` of a new migration, in this order:
   1. `ALTER TABLE board.eagle_row RENAME COLUMN <old> TO <new>;` The indexes of the column follow it.
   2. The whole `board.write_eagle_rows` with the new name.
   3. The whole `board.changed_fields` with the new name. This is the name the change log carries, and
      the API service matches it by exact text with the columns a query depends on.
   4. Every other function that names the column, whole
      (`git grep -n "<old>" -- packages/board-db/sql/migrations`).
2. `down.sql`: the previous functions whole, and the rename back.
3. Change the value in `EAGLE_BOARD_ROW_COLUMN`. The API service names the columns through it, with one
   exception: `bank-eagle-ids.queries.ts` writes `eagle_id` as text. Search `packages/service/src` for the old
   name as text too.
4. Change the tests and fixtures of the API service that name the column as text
   (`git grep -n "<old>" -- packages/service/test`). They are part of the same release.
5. Deploy the database service, then the API service at once.

**What happens in the gap,** from the commit of the migration until the new API pods are up:

- **An open board that filters, sorts or groups by the column stops refreshing and shows its last result.**
  It shows no error. The API service retries its query every second and logs the warning
  `Shared query fetch failed` each time.
- A board opened in the gap with such a query gets no result until the new pod serves it.
- The one request that is not live, `bankEagleIds`, names only `eagle_id`. If that is the renamed column it
  answers `Request failed`.
- Every query that does not name the column works as before.

**Make sure:**

- No rebuild is needed. The values do not change.
- After the API service is up, the warning `Shared query fetch failed` stops. If it goes on, a pod is
  still on the old version or a use of the old name is left.
- The API rollout really fits in 10 minutes. If it cannot be promised, do not rename: add the new column
  (5.2), move the API service to it, then drop the old one (5.6).
- Rolling back is both services again: the `down.sql` renames back, with no rebuild.

### 5.8 Bring a new source table into the flat row

5.3 gives the steps of the migration. How the sync joins the table depends on the table: **agree that with the
owner before you build it.**

## 6. Revert a migration, and apply it again

1. Change its line in `sql/migrations.json` to `"state": "down"`.
2. Deploy the service. At its start each reality runs the migration's `down.sql` and deletes its row from
   `public.board_db_migrations`.
3. To apply it again: change the line back to `"up"` and deploy. The `up.sql` runs again.

Several migrations with the state `down` are reverted last one first.

**A line with the state `down` fails a unit test.** `board-migrations.spec.ts` asserts that every migration
is `up`, and the integration tests expect all of them applied. A release that holds a `down` line changes
those tests with it. This is true for sections 7 and 8 too.

**The service does not know which migration depends on which.** Whether a migration from the middle of the
list can be reverted alone depends only on its `down.sql` and on PostgreSQL. With all the
others applied:

| Reverted alone | Result |
|---|---|
| `board_finish_build` (the last one) | Works. The flat table has no indexes until it is applied again, so board queries scan it. |
| `board_maintenance` | Works. Until it is applied again, the change-log cleanup of the service fails every run. `board_source_triggers` calls its rebuild function, so applying that one while this is `down` fails. |
| `board_source_index_and_trigger_lists` | Its `down.sql` drops the two list functions, which the source tables report and the two migrations `board_source_indexes` and `board_source_triggers` call. Until it is applied again the report cannot count, and neither of the two migrations can be applied or reverted. |
| `board_row_sync` | Works, and no change is lost: a source write still succeeds, and its eagle waits in the sync queue with the reason `sync_failed`. After the migration is applied again the drain writes it. |
| `board_entity_trigger_functions` | **Fails**, and nothing changes: `cannot drop function board.on_badger_change() because other objects depend on it`. The triggers use the functions, so `board_source_triggers` must be `down` too. |
| `board_tables` | **Fails**, and nothing changes: `cannot drop table board.eagle_row because other objects depend on it`. |

A failed revert rolls back everything that start did, and the service does not start (section 12).

**Reverting `board_source_triggers` stops the Board from following the source.** Source writes made while
the triggers are missing never reach the flat table. That is why its `up.sql` ends by computing
every flat row again: the start that applies it again brings the flat table up to date in the same
transaction.

### 6.1 Apply a migration again in one deployment: `timesApplied`

Setting a migration to `down` and back to `up` takes two deployments, and the Board is without that
migration between them. To revert a migration and apply it again in one start, raise its `timesApplied`
in `sql/migrations.json`:

```json
{ "name": "1796256000012_board_source_triggers", "state": "up", "timesApplied": 2 }
```

- A line without `timesApplied` means 1. The number only goes up.
- A database whose own number is lower runs the migration's `down.sql`, then its `up.sql`, in the
  transaction of the start, and remembers the new number (`times_applied` in
  `public.board_db_migrations`).
- A database with the same number does nothing, so a pod that restarts does not apply it again.
- A database that never had the migration applies it once and remembers the number of the file.
- With several raised at once, the reverts go last one first and the applies in order.
- The `down.sql` and `up.sql` that run are the files of the release that raised the number. A changed
  `up.sql` of an applied migration would therefore take effect this way. **That is a fact about the
  service, not a way to change the SQL:** an applied migration is not changed (section 3), and
  `timesApplied` has the one use below.

**When the Board uses it:**

| Event | Raise `timesApplied` of | What the start does |
|---|---|---|
| The source tables were replaced | `board_source_indexes` and `board_source_triggers` | Drops what is left of the Board's indexes and triggers on the source tables, creates them on the new tables, and computes every flat row again. |

**It is not used to change a list.** A trigger or a source index is added or removed by a new migration
(5.3 to 5.5). The two lists are in a migration of their own, `board_source_index_and_trigger_lists`, and the
last migration that replaced a list is in force. The two migrations above only read them, so applying them
again creates what the lists hold at that time.

**Every `down.sql` passes when the source tables were replaced.** The triggers are dropped with
`IF EXISTS`, and the Board's source indexes are found by their comment, so no Board object is left.

## 7. Remove a migration for good

It takes two deployments, in this order:

1. **First deployment:** the line says `"state": "down"`. Every reality reverts the migration.
2. **Second deployment, after every reality has started with the first:** delete the folder and its line in
   `sql/migrations.json`.

**Never delete the folder of a migration that is still applied somewhere.** The service then fails its start
in that reality with:

```
The migration directory is corrupt, the following files are missing: <name>
```

The message is Knex's own.

A migration from the middle of the list can be removed only if its revert works alone (section 6).

## 8. Remove the whole Board from a database

Set every line of `sql/migrations.json` to `"down"` and deploy. Each reality reverts all the
migrations, last one first, in one transaction: the triggers and indexes on the source tables go, and the
schema `board` is dropped. The two tables `public.board_db_migrations` (now empty) and
`public.board_db_migrations_lock` stay.

**The service still starts and keeps running.** Its two jobs and the source tables report call functions
of a schema that is gone, so each of them fails at every interval, and each failure is logged as
`Board job failed` and counted. Stop the service, or take the reality's address away from it, when the
Board is meant to stay removed.

Setting every line back to `"up"` installs the Board again, with a full build of the flat table. Source
writes wait during that build: `docs/decisions/001-initial-build-locks-source-writes.md`.

The file is one for every reality. There is no way to remove the Board from one reality and keep it in
another, except by taking that reality's address away from the service (`docs/06-local-build-run-and-test.md` section 5).

## 9. By hand with `psql`: the edge case

This is not the normal way, and nothing in the service helps with it. It exists for one
situation: one migration must be reverted or applied in one database now, and a deployment cannot do
it.

Two things must change together, in one transaction: the objects (the SQL file) and the row that says the
migration is applied.

**Revert one migration by hand:**

```
psql "<address of the reality's primary database>" -X -v ON_ERROR_STOP=1 -1 \
  -f packages/board-db/sql/migrations/<number>_<name>/down.sql \
  -c "DELETE FROM public.board_db_migrations WHERE name = '<number>_<name>'"
```

**Apply one migration by hand:**

```
psql "<address of the reality's primary database>" -X -v ON_ERROR_STOP=1 -1 \
  -f packages/board-db/sql/migrations/<number>_<name>/up.sql \
  -c "INSERT INTO public.board_db_migrations (name, batch, migration_time)
      SELECT '<number>_<name>', max(batch) + 1, now() FROM public.board_db_migrations"
```

`-1` makes the file and the row one transaction: if the file fails, the row is not written.
`ON_ERROR_STOP=1` stops at the first error.

**What to know before using it:**

- **The next start of the service puts back whatever `sql/migrations.json` says.** A migration reverted by
  hand whose line says `up` is applied again at the next start. So change the file to match, in the same
  piece of work, or the hand-made state lasts only until the next restart of a pod.
- **Never run the file without the row.** The service then believes the old state. A `down.sql` run without
  deleting the row leaves the objects gone and the service sure they exist: its next start changes nothing. For example, the flat table loses its ten indexes and the start reports
  that every migration is in its state.
- **It is one database.** Each reality has its own. The deployment way changes all of them; this changes one.
- **The service may be running.** A revert under a running service makes its jobs fail until the objects are
  back, depending on what was reverted (section 6).
- **A migration applied by hand is remembered as applied once.** The row gets `times_applied` 1. When the
  line in `sql/migrations.json` carries a higher `timesApplied`, the next start reverts that migration and
  applies it again. To avoid it, write the number of the file into the row in the same command: add the column
  `times_applied` and its value to the `INSERT`.
- **Use the file of the commit that is deployed,** not of your working folder.
- **Set what the service sets.** A file run by hand gets neither of the two settings of section 2. Begin
  the command with `-c "SET lock_timeout = '30s'"`, so the file does not wait without end for a table in
  use. `board_source_triggers` also needs
  `-c "SET board.eagles_per_build_chunk = '500'"`, or it fails.

There is no command line for the migrations, on purpose: one could apply or revert without the file, and
the file and the database could then disagree.

## 10. What checks a change

| Check | When it runs | What it finds |
|---|---|---|
| `npm run typecheck` (its part `check:query-metadata`) | By hand, and in the build | The columns of `board.eagle_row` differing between the table, the insert list, the `SET` list, `board.changed_fields` and `EAGLE_BOARD_ROW_COLUMN`; an eagle column the sync reads and `board.on_eagle_change` does not watch. It reads the SQL as text. |
| The unit tests (`npx vitest run`) | By hand | A `sql/migrations.json` that is not valid |
| The service at its start (`loadMigrationsConfig`) | Every start | A `sql/migrations.json` that does not list every folder once, in order |
| The service at its start (`setMigrationStates`) | Every start | SQL that fails; a folder missing for an applied migration |
| The integration tests | By hand, against a disposable database | The SQL really running: all migrations apply in order, the flat table is built, every expected trigger exists, a second start applies nothing, the jobs work. The data is the fixture's five eagles |

**Check these yourself before a release:**

- That a changed column, trigger or computed value has its entry in
  `packages/service/test/source-triggers/source-changes.ts` with the right expected values.
- That an applied migration was not edited (section 3).
- That the objects in a database match its rows in `public.board_db_migrations` (section 9).
- That the release matches the source tables: every column that a function reads still exists. The service
  itself reports missing triggers every minute (`docs/03-board-db-migrations-and-jobs.md` 4.6 and section 6).

## 11. The tests, and how to run them

| Test | What it proves |
|---|---|
| `packages/board-db/test/database/migrations/board-migrations.spec.ts` | The committed `sql/migrations.json` is valid and lists every migration, all `up`. |
| `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts` | On a database with only the source tables: the migrations apply in order, every eagle gets a flat row, every expected trigger exists, a second run applies nothing. |
| The same file, the tests of reverting and of a replaced source table | A migration with the state `down` is not applied, and an applied one is reverted, last one first; the flat rows are computed again when the reverted trigger migration is back to `up`; a start with the same configuration leaves a replaced source table without its triggers; a raised `timesApplied` puts the triggers back and computes the rows again, and the next start applies nothing; a trigger that a later migration added to the list is kept; a failed rebuild applies nothing of that start; every migration reverts after a replacement. |
| `packages/board-db/test/database/jobs/board-jobs.integration.spec.ts` | The drain and the cleanup work against the installed SQL. |
| `packages/board-db/test/database/source-tables/source-tables-report.integration.spec.ts` | The report counts missing triggers and missing source indexes into its two metrics, and counts its own failure. |
| `packages/sql-migrations/test` | The library alone, with small migrations of its own: apply, revert, one transaction, the error messages. |
| `packages/service/test/source-triggers/source-triggers.integration.spec.ts` | Every trigger: for each column it compares, and for an inserted and a deleted row of each source table, the exact flat columns that change and the exact change-log rows. It fails when a flat column or a compared column has no entry in `source-changes.ts`. |
| `packages/service/test/**/*.integration.spec.ts` | The API service's queries against the installed Board. Their fixture runs the `up.sql` files of the migrations that are `up`, without the service, and sets the build chunk size itself. So does `npm run db:install` (`scripts/database.mjs`). |

**The numbers that change with the SQL:**

- The number of migrations, when a migration is added or removed. It is 14, in three files:
  `board-migrations.spec.ts`, `board-migrations.integration.spec.ts` (in an assertion and in the name of a
  test) and `test/app/app.module.integration.spec.ts`.
- The folder names of five migrations, held as constants at the top of
  `board-migrations.integration.spec.ts`, when one of those folders gets another number.
- The number of triggers, in `board-migrations.integration.spec.ts`, when a trigger is added or removed.
  It is three for each row of `board.expected_source_triggers()`: 57. The file also holds 54 (one
  source table without its triggers) and 60 (one row added to the list), in several places: change each.
  `docs/02-flat-table-sync-and-triggers.md` 5.1 has the number too.

To run them:

```
npm run typecheck
npm run build:board-db
npx vitest run
```

The integration tests need a disposable database. They **drop the schemas `board`, `herd`, `zoo` and
`upstream`** of the database they are given, source tables and data included. Read `docs/06-local-build-run-and-test.md`
section 6.2 before the first run.

```
npm run test:integration
```

The integration tests are what executes a SQL change before it is deployed. Run them for every one.

## 12. When a start fails

A start is one transaction for each reality. A failure changes nothing in that reality: the transaction is rolled
back, reverts included. The realities are migrated one after another (`opr`, `drl`, `sim`), so those before
the failed one are already migrated and stay so. The process ends with exit code 1, and the platform starts
it again.

Every message of a failed migration begins with `Board migrations failed for reality <reality>: `. The
table shows what follows it.

| Message | Cause | What to do |
|---|---|---|
| `<file>: Invalid migrations configuration: it must list every migration once, in order.` followed by the configured and the existing names | `sql/migrations.json` and the folders of `sql/migrations/` differ | Make them equal. This fails before any database is touched. |
| `<file>: Invalid migrations configuration:` followed by a line for each wrong field, or `<file>:` followed by a JSON error | `sql/migrations.json` is not valid JSON, or a line has a wrong field: a `state` that is not `up` or `down`, a `timesApplied` that is not a whole number above 0 | Correct the file. This fails before any database is touched. |
| `Invalid configuration:` followed by the name of a variable | A variable of the service is missing or has an invalid value (`docs/03-board-db-migrations-and-jobs.md` section 8) | Correct the variable. This fails before any database is touched. |
| `Migration <name> failed (up.sql): <the database error>` | The SQL failed in that reality | Read the database error. A `lock timeout` means a table was in use for longer than `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS`: the restart tries again. |
| `Migration <name> failed (down.sql): cannot drop ... because other objects depend on it` | A migration from the middle was reverted while a later one still uses it | Revert the later ones too (section 6). |
| `The migration directory is corrupt, the following files are missing: <name>` (Knex's own message) | A migration that is applied in that reality has no folder | Put the folder back, revert the migration, then remove it (section 7). |
| `Migration 1796256000012_board_source_triggers failed (up.sql): <the database error>` | Its rebuild failed: a source table held for longer than the lock timeout, or a release that reads a column the tables no longer have | Read the database error. Nothing of that start was applied; the next start tries again. |

## 13. Looking at a database

What is applied in a reality, asked from its primary database:

```sql
SELECT name, times_applied, migration_time FROM public.board_db_migrations ORDER BY id;
```

`times_applied` is the number to compare with `timesApplied` in `sql/migrations.json` after the source
tables were replaced (6.1).

Whether the triggers are there. The count must be three for each row of
`board.expected_source_triggers()`; `SELECT * FROM board.missing_source_triggers();` lists the missing ones.

```sql
SELECT count(*) FROM pg_trigger
 WHERE NOT tgisinternal
   AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'));
```

More such queries are in `docs/07-monitoring-and-repair.md`.

