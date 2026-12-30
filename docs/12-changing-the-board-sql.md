# Changing the board SQL: every operation, check and test

This is the guide for a developer who has to change, add or remove something the Board installs in the
database: a table, a column, a function, a trigger, an index. It says how the SQL gets from a file to a
database, every operation there is, what checks each one, and what to do when one fails.

The design behind it is in `docs/03-board-db.md` section 4. What the SQL does is in
`docs/02-board-database.md`.

Everything marked **tried** was run on a disposable test database on 2026-12-30. Everything marked **not
tried** was not.

## 1. The whole way in one picture

```
 the board kit                           the database service                   each reality's database
 migrations-opencode/board-kit           packages/board-db

 templates/<name>/up.sql    ──render──▶  sql/migrations/<version>_<name>/
           <name>/down.sql                  up.sql, down.sql
 names.herd.json                                    │
 render.mjs                              sql/migrations.json                    public.board_db_migrations
                                           one line for each folder:   ──at──▶    one row for each applied
                                           "up" or "down"              start      migration
```

1. **A person writes SQL in a template** of the kit. In a template the source tables and columns are
   placeholders, such as `{{eagle.clan}}`.
2. **The kit renders** the templates into folders, with the names of this repository's database
   (`names.herd.json`). The folders are copied into `packages/board-db/sql/migrations`.
3. **`sql/migrations.json` says which state each folder must be in:** `up` (applied) or `down` (not applied).
4. **At its start the service makes each reality match the file.** It reverts what is applied and must be
   `down`, and applies what is missing and must be `up`. All of it is one transaction for each reality.
5. **The database remembers what is applied** in the table `public.board_db_migrations`, by folder name.

There is no other way in. The service has no command, no endpoint and no switch that applies a migration.

## 2. The parts, and who writes each

| Part | Where | Who changes it |
|---|---|---|
| Templates | `migrations-opencode/board-kit/templates/<name>/up.sql`, `down.sql` | A developer. This is the only place SQL is written. |
| The list of migrations, in order | `MIGRATIONS` in `migrations-opencode/board-kit/render.mjs` | A developer, when a migration is added or removed. |
| The names of the source tables and columns | `migrations-opencode/board-kit/names.herd.json` (format: `NAMES.md`) | A developer, when the SQL reads a new source column. |
| Rendered migrations | `packages/board-db/sql/migrations/<version>_<name>/` | Nobody by hand. They are the output of the render. |
| The state of each migration | `packages/board-db/sql/migrations.json` | A developer. Reviewed and deployed like code. One file for every reality. |
| What is applied | `public.board_db_migrations` in each reality's primary database | The service. A person only in the case of section 9. |
| The code that applies | `packages/sql-migrations`, and `packages/board-db/src/database/migrations` | Rarely. |

The version in a folder's name is `firstMigrationVersion` of the names file plus the migration's place in
`MIGRATIONS`. The folders are applied in the order of their names.

## 3. The rule that decides how a change is made

**The service applies a migration once for each database, by its folder name. It never looks at the SQL of a
migration it has already applied.**

So a changed `up.sql` does nothing in a database that applied the old one, and nothing reports it. This gives
two cases:

| Has a database outside the tests applied the migration? | How its SQL is changed |
|---|---|
| **No.** This is the state on 2026-12-30: no database has. | Change the template, render, copy (section 4). |
| **Yes** | The applied migration is not changed again. The change is a new migration (section 5). |

Ask the owner which case you are in if you do not know. The repository cannot tell you.

## 4. Change SQL that no database has applied yet

**Tried**, many times. This is how every change was made so far.

1. **Find the template.** Each object is created in exactly one:

   ```
   git grep -n "board.<name>" -- migrations-opencode/board-kit/templates
   ```

2. **Change `up.sql`, and `down.sql` so that it still removes exactly what `up.sql` creates.**
3. **Render**, from `migrations-opencode/board-kit`, into a folder outside the repository:

   ```
   node render.mjs names.herd.json <output folder>
   ```

   A wrong placeholder or name stops it with `RENDER FAILED`, and nothing is written.

4. **Copy** the folders of `<output folder>/migrations/` over those of `packages/board-db/sql/migrations/`.
   Copy nothing else.
5. **Read `git diff -- packages/board-db/sql/migrations`.** It must show your change and nothing else.
6. **Run the checks** of section 10.

The exact steps for each kind of change, with every place that must agree, are the two skills:

| Change | Skill |
|---|---|
| A function, a trigger function, a trigger, an index, a table change | `.opencode/skills/change-board-sql` |
| A new column of `board.eagle_row` (six places must agree) | `.opencode/skills/add-flat-row-column` |

A person follows them the same way an agent does.

## 5. Add a migration

Needed in two cases: something new that fits no existing migration, or any change after a database has
applied the migrations.

1. Create `migrations-opencode/board-kit/templates/<name>/` with `up.sql` and `down.sql`.
2. Add `<name>` at the end of `MIGRATIONS` in `render.mjs`. The render stops if the list and the template
   folders differ.
3. Render and copy (section 4, steps 3 to 5). The new folder gets the next version.
4. Add its line at the end of `packages/board-db/sql/migrations.json`:

   ```json
   { "name": "<version>_<name>", "state": "up" }
   ```

5. Change the number of migrations in the two tests that count them (section 11).
6. Deploy the service. Each reality applies the new migration at its start.

**Tried:** the service applying a migration that is missing from a database, and a start with a file that
does not list every folder (it fails, section 12). **Not tried:** a fifteenth migration itself; none was ever
added.

**What a new migration must hold when it changes something that is applied:**

- **A changed function:** the whole `CREATE OR REPLACE FUNCTION` again. Its `down.sql` holds the whole old
  function. The function then exists in two templates, and the last one is in force. The metadata check
  already reads it that way.
- **A new column of the flat row:** `ALTER TABLE board.eagle_row ADD COLUMN ...`, the whole of
  `board.changed_fields`, `board.write_eagle_rows` and the trigger function again, and a way to give the
  rows that exist their value. That way is not decided: through the sync queue (no lock, rows are incomplete
  for a while) or under a lock on the source tables (complete at once, source writes wait).
  `docs/08-not-built.md` 1.2.

These steps are **not written as a skill and were never done**. Both skills stop at this case.

## 6. Revert a migration, and apply it again

**Tried.**

1. Change its line in `sql/migrations.json` to `"state": "down"`.
2. Deploy the service. At its start each reality runs the migration's `down.sql` and deletes its row from
   `public.board_db_migrations`.
3. To apply it again: change the line back to `"up"` and deploy. The `up.sql` runs again.

Several migrations with the state `down` are reverted last one first.

**The service does not know which migration depends on which.** Whether a migration from the middle of the
list can be reverted alone depends only on its `down.sql` and on PostgreSQL. What was tried, with all the
others applied:

| Reverted alone | Result |
|---|---|
| `board_finish_build` (the last one) | Works. The flat table has no indexes until it is applied again, so board queries scan it. |
| `board_maintenance` | Works. Until it is applied again, the change-log cleanup of the service fails every run. |
| `board_row_sync` | Works, and no change is lost: a source write still succeeds, and its eagle waits in the sync queue with the reason `sync_failed`. After the migration is applied again the drain writes it. |
| `board_entity_trigger_functions` | **Fails**, and nothing changes: `cannot drop function board.on_badger_change() because other objects depend on it`. The triggers use the functions, so `board_source_triggers` must be `down` too. |
| `board_tables` | **Fails**, and nothing changes: `cannot drop table board.eagle_row because other objects depend on it`. |

A failed revert rolls back everything that start did, and the service does not start (section 12).

**Reverting `board_source_triggers` stops the Board from following the source.** Source writes made while
the triggers are missing never reach the flat table, also after the triggers are back. The flat table then
has to be computed again (`CALL board.rebuild()`). This was **not tried** here.

## 7. Remove a migration for good

**Tried.** It takes two deployments, in this order:

1. **First deployment:** the line says `"state": "down"`. Every reality reverts the migration.
2. **Second deployment, after every reality has started with the first:** delete the template folder, its
   name in `MIGRATIONS`, the rendered folder, and the line in `sql/migrations.json`.

**Never delete the folder of a migration that is still applied somewhere.** The service then fails its start
in that reality with:

```
The migration directory is corrupt, the following files are missing: <name>
```

Removing a migration from the middle changes the versions of the ones after it, because a version is the
place in `MIGRATIONS`. Their folder names change, and a database that applied them under the old names fails
the same way. So after a database has applied the migrations, only the last migration can be removed.

## 8. Remove the whole Board from a database

**Tried.** Set every line of `sql/migrations.json` to `"down"` and deploy. Each reality reverts all the
migrations, last one first, in one transaction: the triggers and indexes on the source tables go, and the
schema `board` is dropped. The two tables `public.board_db_migrations` (now empty) and
`public.board_db_migrations_lock` stay.

Setting every line back to `"up"` installs the Board again, with a full build of the flat table. Source
writes wait during that build: `docs/decisions/002-initial-build-is-a-migration-that-locks-source-writes.md`.

The file is one for every reality. There is no way to remove the Board from one reality and keep it in
another, except by taking that reality's address away from the service (`docs/07-development.md` section 5).

## 9. By hand with `psql`: the edge case

**Tried.** This is not the normal way, and nothing in the service helps with it. It exists for one
situation: the owner decides that one migration must be reverted or applied in one database now, and a
deployment cannot do it.

Two things must change together, in one transaction: the objects (the SQL file) and the row that says the
migration is applied.

**Revert one migration by hand:**

```
psql "<address of the reality's primary database>" -X -v ON_ERROR_STOP=1 -1 \
  -f packages/board-db/sql/migrations/<version>_<name>/down.sql \
  -c "DELETE FROM public.board_db_migrations WHERE name = '<version>_<name>'"
```

**Apply one migration by hand:**

```
psql "<address of the reality's primary database>" -X -v ON_ERROR_STOP=1 -1 \
  -f packages/board-db/sql/migrations/<version>_<name>/up.sql \
  -c "INSERT INTO public.board_db_migrations (name, batch, migration_time)
      SELECT '<version>_<name>', max(batch) + 1, now() FROM public.board_db_migrations"
```

`-1` makes the file and the row one transaction: if the file fails, the row is not written.
`ON_ERROR_STOP=1` stops at the first error.

**What to know before using it:**

- **The next start of the service puts back whatever `sql/migrations.json` says.** A migration reverted by
  hand whose line says `up` is applied again at the next start. So change the file to match, in the same
  piece of work, or the hand-made state lasts only until the next restart of a pod.
- **Never run the file without the row.** The service then believes the old state. A `down.sql` run without
  deleting the row leaves the objects gone and the service sure they exist: its next start changes nothing,
  and nothing reports it. This was tried: the flat table had lost its ten indexes and the start reported
  that every migration was in its state.
- **It is one database.** Each reality has its own. The deployment way changes all of them; this changes one.
- **The service may be running.** A revert under a running service makes its jobs fail until the objects are
  back, depending on what was reverted (section 6).
- **Use the file of the commit that is deployed,** not of your working folder.

There was a Knex command line in this repository (`npm run knex:board-db`). It was removed on purpose: it
could apply or revert without the file, so the file and the database could disagree.

## 10. What checks a change

| Check | When it runs | What it finds | What it does not find |
|---|---|---|---|
| The render (`render.mjs`) | When you render | An unknown placeholder, a name missing from the names file, template folders that differ from `MIGRATIONS` | Wrong SQL |
| `npm run typecheck` (its part `check:query-metadata`) | By hand, and in the build | The columns of `board.eagle_row` differing between the table, the insert list, the `SET` list, `board.changed_fields` and `EAGLE_BOARD_ROW_COLUMN`; an eagle column the sync reads and `board.on_eagle_change` does not watch | It reads the SQL as text and never runs it. It does not check the values computed for a column, or the trigger of any table but the eagle's. |
| The unit tests (`npx vitest run`) | By hand, and in the build | A `sql/migrations.json` that is not valid | Anything in the SQL |
| The service at its start (`loadMigrationsConfig`) | Every start | A `sql/migrations.json` that does not list every folder once, in order | |
| The service at its start (`setMigrationStates`) | Every start | SQL that fails; a folder missing for an applied migration | SQL that runs and does the wrong thing |
| The integration tests | By hand, against a disposable database | The SQL really running: all migrations apply in order, the flat table is built, the 57 triggers exist, a second start applies nothing, the jobs work | Only what the fixture's five eagles show |
| The kit's own test (`migrations-opencode/board-kit-test`) | By hand, with Docker | After each kind of source write, the flat table equals what `CALL board.rebuild()` computes | It was not run on 2026-12-30: whether it passes with today's templates is not known. |

**Nothing checks these. A person has to.**

- That an applied migration was not edited (section 3).
- That the objects in a database match its rows in `public.board_db_migrations` (section 9).
- That the triggers are still on the source tables after a start. When the source tables are replaced the
  triggers go with them, and the service stays ready: `docs/08-not-built.md` 1.1.

## 11. The tests, and how to run them

| Test | What it proves |
|---|---|
| `packages/board-db/test/database/migrations/board-migrations.spec.ts` | The committed `sql/migrations.json` is valid and lists 14 migrations, all `up`. |
| `packages/board-db/test/database/migrations/board-migrations.integration.spec.ts` | On a database with only the source tables: the 14 migrations apply in order, every eagle gets a flat row, 57 triggers exist, a second run applies nothing. |
| `packages/board-db/test/database/jobs/board-jobs.integration.spec.ts` | The drain and the cleanup work against the installed SQL. |
| `packages/sql-migrations/test` | The library alone, with small migrations of its own: apply, revert, one transaction, the error messages. |
| `packages/service/test/*.integration.spec.ts` | The API service's queries against the installed Board. Their fixture runs the `up.sql` files of the migrations that are `up`. |

**The numbers that change with the SQL:** `14` in the two `board-migrations` tests when a migration is added
or removed, and `57` in the integration test when a trigger is added or removed.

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

A failed start changes nothing in that reality: the transaction is rolled back, reverts included. The
process ends with exit code 1, and the platform starts it again. The error names the reality.

| Message | Cause | What to do |
|---|---|---|
| `<file>: Invalid migrations configuration: it must list every migration once, in order.` followed by the configured and the existing names | `sql/migrations.json` and the folders of `sql/migrations/` differ | Make them equal. This fails before any database is touched. |
| `Migration <name> failed (up.sql): <the database error>` | The SQL failed in that reality | Read the database error. A `lock timeout` means a source table was busy for 30 seconds: the restart tries again. |
| `Migration <name> failed (down.sql): cannot drop ... because other objects depend on it` | A migration from the middle was reverted while a later one still uses it | Revert the later ones too (section 6). |
| `The migration directory is corrupt, the following files are missing: <name>` | A migration that is applied in that reality has no folder | Put the folder back, revert the migration, then remove it (section 7). |

All four were **tried**, except the lock timeout.

## 13. Looking at a database

What is applied in a reality, asked from its primary database:

```sql
SELECT name, migration_time FROM public.board_db_migrations ORDER BY id;
```

Whether the triggers are there (57 today):

```sql
SELECT count(*) FROM pg_trigger
 WHERE NOT tgisinternal
   AND tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = to_regnamespace('board'));
```

More such queries are in `docs/09-operations.md`.

## 14. What is not built or not decided

- **The steps for changing a migration that a database has applied** (section 5). Known in outline, never
  done.
- **Making the Board again after the source tables are replaced.** The triggers and the indexes on the
  source tables are lost with the old tables. `OPEN_PRODUCTION_QUESTIONS.md` question 54.
- **Two pods that start at the same moment** on a first install or a revert. Read from Knex's code and not
  tried: `docs/03-board-db.md` 4.3.
- **One command for render and copy.** Today they are two steps by hand (section 4).
