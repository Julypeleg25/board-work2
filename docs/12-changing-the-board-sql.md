# Changing the board SQL: every operation, check and test

This is the guide for a developer who has to change, add or remove something the Board installs in the
database: a table, a column, a function, a trigger, an index. It says how the SQL gets from a file to a
database, every operation there is, what checks each one, and what to do when one fails.

The design behind it is in `docs/03-board-db.md` section 4. What the SQL does is in
`docs/02-board-database.md`.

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
| `board.eagles_per_build_chunk` | `HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK` | 500 | `board_initial_build`: the eagles it computes in one statement. Without the setting the migration fails. |

## 3. The rule that decides how a change is made

**The service applies a migration once for each database, by its folder name. It never looks at the SQL of a
migration it has already applied.**

So a changed `up.sql` does nothing in a database that applied the old one, and nothing reports it. This gives
two cases:

| Has a database outside the tests applied the migration? | How its SQL is changed |
|---|---|
| **No.** This is the state today: no database has. | Change the files of the migration (section 4). |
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

A person follows them the same way an agent does.

## 5. Add a migration

Needed in two cases: something new that fits no existing migration, or any change after a database has
applied the migrations.

1. Create the folder `packages/board-db/sql/migrations/<number>_<name>/` with `up.sql` and `down.sql`. The
   number is one higher than the last folder's.
2. Add its line at the end of `packages/board-db/sql/migrations.json`:

   ```json
   { "name": "<number>_<name>", "state": "up" }
   ```

3. Change the number of migrations in the two tests that count them (section 11).
4. Deploy the service. Each reality applies the new migration at its start.

**What a new migration must hold when it changes something that is applied:**

- **A changed function:** the whole `CREATE OR REPLACE FUNCTION` again. Its `down.sql` holds the whole old
  function. The function then exists in two migrations, and the last one is in force. The metadata check
  already reads it that way.
- **A new column of the flat row:** `ALTER TABLE board.eagle_row ADD COLUMN ...`, then the whole of
  `board.changed_fields`, `board.write_eagle_rows` and the trigger function again, and one line that gives
  the existing rows their value: `INSERT INTO board.rebuild_request (blocks_source_writes) VALUES (...)`.
  The `down.sql` deletes nothing from the request table. The value decides how the rows are computed
  (`docs/03-board-db.md` 4.6 and section 5):
  - **`true`:** the service computes every row right after the migrations of that start, in a second
    transaction, with source writes waiting. Every row gets the value at one moment. Between the two
    commits, which is the time of the rebuild, boards read rows without the value.
  - **`false`:** the rebuild job does it in the background, 500 eagles a step. No write waits, and rows
    are without the value until it ends.
- **A change that reads a new source column or table:** the first line of the `up.sql` reads it, for
  example `SELECT new_column FROM herd.fox LIMIT 0;`. A release that is deployed before the source tables
  have the column then fails at the migration and changes nothing, instead of creating functions that fail
  later inside a writer's statement.

These steps are **not written as a skill**. Both skills stop at this case, and no migration of this kind
exists yet.

## 6. Revert a migration, and apply it again

1. Change its line in `sql/migrations.json` to `"state": "down"`.
2. Deploy the service. At its start each reality runs the migration's `down.sql` and deletes its row from
   `public.board_db_migrations`.
3. To apply it again: change the line back to `"up"` and deploy. The `up.sql` runs again.

Several migrations with the state `down` are reverted last one first.

**The service does not know which migration depends on which.** Whether a migration from the middle of the
list can be reverted alone depends only on its `down.sql` and on PostgreSQL. With all the
others applied:

| Reverted alone | Result |
|---|---|
| `board_finish_build` (the last one) | Works. The flat table has no indexes until it is applied again, so board queries scan it. |
| `board_maintenance` | Works. Until it is applied again, the change-log cleanup and the rebuild job of the service fail every run, and nothing is restored at a start. |
| `board_row_sync` | Works, and no change is lost: a source write still succeeds, and its eagle waits in the sync queue with the reason `sync_failed`. After the migration is applied again the drain writes it. |
| `board_entity_trigger_functions` | **Fails**, and nothing changes: `cannot drop function board.on_badger_change() because other objects depend on it`. The triggers use the functions, so `board_source_triggers` must be `down` too. |
| `board_tables` | **Fails**, and nothing changes: `cannot drop table board.eagle_row because other objects depend on it`. |

A failed revert rolls back everything that start did, and the service does not start (section 12).

**Reverting `board_source_triggers` stops the Board from following the source.** Source writes made while
the triggers are missing never reach the flat table. That is why its `up.sql` ends by adding a row to
`board.rebuild_request`: the start that applies it again also computes every flat row again, in the same
transaction, once every migration is `up`.

### 6.1 Apply a migration again in one deployment: `timesApplied`

Setting a migration to `down` and back to `up` takes two deployments, and the Board is without that
migration between them. To revert a migration and apply it again in one start, raise its `timesApplied`
in `sql/migrations.json`:

```json
{ "name": "1796256000010_board_source_triggers", "state": "up", "timesApplied": 2 }
```

- A line without `timesApplied` means 1. The number only goes up.
- A database whose own number is lower runs the migration's `down.sql`, then its `up.sql`, in the
  transaction of the start, and remembers the new number (`times_applied` in
  `public.board_db_migrations`).
- A database with the same number does nothing, so a pod that restarts does not apply it again.
- A database that never had the migration applies it once and remembers the number of the file.
- With several raised at once, the reverts go last one first and the applies in order.
- The `down.sql` and `up.sql` that run are the files of the release that raised the number. So this is
  also how a changed `up.sql` of an applied migration takes effect, as long as its `down.sql` can revert
  what the old `up.sql` created.

**When the Board uses it:**

| Event | Raise `timesApplied` of | What the start does |
|---|---|---|
| The source tables were replaced | `board_source_indexes` and `board_source_triggers` | Drops what is left of the Board's indexes and triggers on the source tables, creates them on the new tables, and computes every flat row again. |
| A trigger is added to `board.expected_source_triggers()`, or removed from it | `board_source_triggers` | Drops the triggers of the list the database has, creates those of the new list, and computes every flat row again. |
| A lookup is added to `board.required_source_indexes()`, or removed from it | `board_source_indexes` | Drops the indexes the Board created, and creates one for each lookup of the new list that no index serves. |

Tested on the test database on 2026-12-31: a replaced source table, a start with the same number (nothing
happens, the triggers stay missing), a start with the raised number, a second start with it (nothing
happens), a trigger that the list no longer has, and a release that reads a column the new table does not
have (the start fails and nothing is applied). Not tried: a changed list of indexes, and any of it on a
database of real size.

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

A migration from the middle of the list can be removed only if its revert works alone (section 6).

## 8. Remove the whole Board from a database

Set every line of `sql/migrations.json` to `"down"` and deploy. Each reality reverts all the
migrations, last one first, in one transaction: the triggers and indexes on the source tables go, and the
schema `board` is dropped. The two tables `public.board_db_migrations` (now empty) and
`public.board_db_migrations_lock` stay.

Setting every line back to `"up"` installs the Board again, with a full build of the flat table. Source
writes wait during that build: `docs/decisions/002-initial-build-is-a-migration-that-locks-source-writes.md`.

The file is one for every reality. There is no way to remove the Board from one reality and keep it in
another, except by taking that reality's address away from the service (`docs/07-development.md` section 5).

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
  deleting the row leaves the objects gone and the service sure they exist: its next start changes nothing,
  and nothing reports it. For example, the flat table loses its ten indexes and the start reports
  that every migration is in its state.
- **It is one database.** Each reality has its own. The deployment way changes all of them; this changes one.
- **The service may be running.** A revert under a running service makes its jobs fail until the objects are
  back, depending on what was reverted (section 6).
- **Use the file of the commit that is deployed,** not of your working folder.
- **Set what the service sets.** A file run by hand gets neither of the two settings of section 2. Begin
  the command with `-c "SET lock_timeout = '30s'"`, so the file does not wait without end for a table in
  use. `board_initial_build` also needs
  `-c "SET board.eagles_per_build_chunk = '500'"`, or it fails.

There was a Knex command line in this repository (`npm run knex:board-db`). It was removed on purpose: it
could apply or revert without the file, so the file and the database could disagree.

## 10. What checks a change

| Check | When it runs | What it finds | What it does not find |
|---|---|---|---|
| `npm run typecheck` (its part `check:query-metadata`) | By hand, and in the build | The columns of `board.eagle_row` differing between the table, the insert list, the `SET` list, `board.changed_fields` and `EAGLE_BOARD_ROW_COLUMN`; an eagle column the sync reads and `board.on_eagle_change` does not watch | It reads the SQL as text and never runs it. It does not check the values computed for a column, or the trigger of any table but the eagle's. |
| The unit tests (`npx vitest run`) | By hand | A `sql/migrations.json` that is not valid | Anything in the SQL |
| The service at its start (`loadMigrationsConfig`) | Every start | A `sql/migrations.json` that does not list every folder once, in order | |
| The service at its start (`setMigrationStates`) | Every start | SQL that fails; a folder missing for an applied migration | SQL that runs and does the wrong thing |
| The integration tests | By hand, against a disposable database | The SQL really running: all migrations apply in order, the flat table is built, every expected trigger exists, a second start applies nothing, the jobs work | Only what the fixture's five eagles show |

**Nothing checks these. A person has to.**

- That an applied migration was not edited (section 3).
- That the objects in a database match its rows in `public.board_db_migrations` (section 9).
- That the release matches the source tables. The service checks at each start and every minute that the
  triggers are there (`docs/03-board-db.md` 4.6 and section 6), not that a column a function reads still
  exists.

## 11. The tests, and how to run them

| Test | What it proves |
|---|---|
| `packages/board-db/test/database/migrations/board-migrations.spec.ts` | The committed `sql/migrations.json` is valid and lists every migration, all `up`. |
| `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts` | On a database with only the source tables: the migrations apply in order, every eagle gets a flat row, every expected trigger exists, a second run applies nothing. |
| `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts`, the restore tests | A replaced source table gets its triggers back and the rows are computed again; a request that blocks source writes is served at the next start; a failed restore leaves the triggers missing; nothing is restored while a migration is `down`; every migration reverts after a replacement. |
| `packages/board-db/test/database/jobs/board-jobs.integration.spec.ts` | The drain, the cleanup and the rebuild in the background work against the installed SQL. |
| `packages/board-db/test/database/source-tables/source-tables-report.integration.spec.ts` | The report counts missing triggers and missing source indexes into its two metrics, and counts its own failure. |
| `packages/sql-migrations/test` | The library alone, with small migrations of its own: apply, revert, one transaction, the error messages. |
| `packages/service/test/**/*.integration.spec.ts` | The API service's queries against the installed Board. Their fixture runs the `up.sql` files of the migrations that are `up`, without the service, and sets the build chunk size itself. So does `npm run db:install` (`scripts/database.mjs`). |

**The numbers that change with the SQL:**

- The number of migrations, in the two `board-migrations` tests, when a migration is added or removed. It
  is 14 today.
- The number of triggers, in the integration test, when a trigger is added or removed. It is three for
  each row of `board.expected_source_triggers()`; `docs/02-board-database.md` 5.1 has the number.

To run them:

```
npm run typecheck
npm run build:board-db
npx vitest run
```

The integration tests need a disposable database. They **drop the schemas `board`, `herd`, `zoo` and
`upstream`** of the database they are given, source tables and data included. Read `docs/07-development.md`
section 6.2 before the first run.

```
npm run db:test:up
npm run test:integration
npm run db:test:down
```

`npm run db:test:up` starts a local database in Docker on port 55433 and marks it as disposable.
`npm run db:test:down` removes it.

**A SQL change that the integration tests did not run was not executed anywhere.** Say so when you hand the
change over.

## 12. When a start fails

A start is one transaction for each reality: the migrations, then the rebuild a migration asked for
(`docs/03-board-db.md` 4.6). A failure of either changes nothing in that reality: the transaction is rolled
back, reverts included. Either way the process ends with exit code 1, and the platform starts it again. The error names
the reality.

| Message | Cause | What to do |
|---|---|---|
| `<file>: Invalid migrations configuration: it must list every migration once, in order.` followed by the configured and the existing names | `sql/migrations.json` and the folders of `sql/migrations/` differ | Make them equal. This fails before any database is touched. |
| `Migration <name> failed (up.sql): <the database error>` | The SQL failed in that reality | Read the database error. A `lock timeout` means a table was in use for longer than `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS`: the restart tries again. |
| `Migration <name> failed (down.sql): cannot drop ... because other objects depend on it` | A migration from the middle was reverted while a later one still uses it | Revert the later ones too (section 6). |
| `The migration directory is corrupt, the following files are missing: <name>` | A migration that is applied in that reality has no folder | Put the folder back, revert the migration, then remove it (section 7). |
| `Board restore on the source tables failed for reality <reality>: <the database error>` | The rebuild after the migrations failed: a source table held for longer than the lock timeout, or a release that reads a column the tables no longer have | Read the database error. The migrations of that start were rolled back with it; the next start tries again. |

## 13. Looking at a database

What is applied in a reality, asked from its primary database:

```sql
SELECT name, migration_time FROM public.board_db_migrations ORDER BY id;
```

Whether the triggers are there. The count must be three for each row of
`board.expected_source_triggers()`; `SELECT * FROM board.missing_source_triggers();` lists the missing ones.

```sql
SELECT count(*) FROM pg_trigger
 WHERE NOT tgisinternal
   AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'));
```

More such queries are in `docs/09-operations.md`.

## 14. What is not built or not decided

- **The steps for changing a migration that a database has applied** (section 5). Known in outline; no such
  migration exists yet.
- **Two pods that start at the same moment** on a first install or a revert. They are not
  coordinated: `docs/03-board-db.md` 4.3.
- **A test that compares the flat table with a full rebuild after each kind of source write.** The board
  kit had one. The kit was temporary and was removed; its test went with it and is in the git
  history (`migrations-opencode/board-kit-test`, before the removal).
