# Handoff: the Board after the source tables are replaced

Written on 2026-12-31 by the assistant, for the owner. It covers one topic of one long session: what
happens to the Board when the replicator replaces the source tables, what was built for it, why, and what
I would now undo. The full code of the replicator's functions is in the appendix.

## 0. Update, later on 2026-12-31: way B of section 5 was done

The owner chose way B. It is in the working tree, not committed:

- The table `board.rebuild_request`, the function `board.rebuild_if_requested`, the background rebuild job
  with `board.rebuild_next_eagles`, the service's second step after the migrations, and the migration
  `board_initial_build` are removed.
- The migrations were reordered so that the rebuild function exists before the trigger migration calls it.
- After that, still on 2026-12-31, the two lists (`board.required_source_indexes()`,
  `board.expected_source_triggers()`) were moved into a migration of their own,
  `1796256000003_board_source_index_and_trigger_lists`, and every later folder got a number one higher. The
  migrations are 14, ending with `1796256000011_board_maintenance`,
  `1796256000012_board_source_triggers`, `1796256000013_board_finish_build`. Reason: a later migration that
  adds a trigger replaces the list, and the trigger migration, applied again after a replacement, must then
  create the triggers of that list and not put an old list back. Adding or removing a trigger or an index
  is a new migration and never a raised `timesApplied`
  (`packages/board-db/docs/10-board-sql-migration-procedures.md` 5.3 to 5.5).
- `board_source_triggers/up.sql` now does everything: it creates the triggers, runs `ANALYZE` and cleans
  the GIN indexes, and computes every flat row. This is the first build of a new database, and the rebuild
  when the migration is applied again by a raised `timesApplied`.
- The service only applies migrations. A failed rebuild is a failed migration:
  `Migration 1796256000011_board_source_triggers failed (up.sql)`.
- `timesApplied` and the report of missing triggers stay.

Checked: typecheck passes, 82 integration tests and 27 unit tests pass. Sections 4 and 5 below describe
the state before this, and are kept as the record of how it got there.

## 1. The short version

- **The problem is real and small.** A replacement removes the Board's triggers from the source tables.
  After it, three things are needed: the triggers back, the indexes back, every flat row computed again.
- **What was built for it is larger than the problem.** Two sessions built on top of each other on the
  same day, and the result has five moving parts where one or two would do. Section 5 lists them and says
  which I would remove.
- **The replacement itself was not changed.** A simpler one was designed in the conversation and is not
  written. Section 6.
- **State of the repository:** one commit of mine, not pushed, and uncommitted changes on top. Section 4.

## 2. How the replacement works today

A person calls one function of the schema `replications` in `psql`, with a list of table names and three
schemas: the side schema (new data), the live schema, and a backup schema. One call is one transaction.

For each table name, three tables are replaced: the table, `<table>_sync` and `<table>_monitor`. For each
of the three:

1. The old backup of that table is dropped.
2. The live table is copied to the backup schema: `CREATE TABLE ... (LIKE ... INCLUDING CONSTRAINTS
   INCLUDING INDEXES INCLUDING DEFAULTS)`, then `INSERT INTO ... SELECT *`.
3. The live table is dropped.
4. The side table is copied into the live schema, the same way.

The variant with views saves the creation scripts of the listed views, drops the views, and creates them
again after the tables.

What follows from the code:

| Fact | Effect |
|---|---|
| The live table is dropped and a new one created | Every trigger on it is gone, also the Board's. Grants, ownership, comments and foreign keys are not copied. |
| `LIKE ... INCLUDING INDEXES` | The new table has the side table's indexes, under new names. |
| Every row is copied twice, into tables that already have their indexes | Slow, and the dropped table stays locked until the whole call commits. |
| A table missing on the side only adds a line to the error log | The other tables are still replaced. A call can end half done without failing. |
| No `ANALYZE` | The new tables have no planner statistics until autovacuum reaches them. |
| `INCLUDING DEFAULTS` | A serial column would keep using the side table's sequence. Not checked whether the source tables have one. |

Not seen: `replications.get_views_creation_scripts`, which the views variant calls.

## 3. What the owner said (2026-12-31)

These decide the design, so they are kept word for word where short.

1. The Board should learn about a replacement "more by migrations, less in general comparisons".
2. A number in `migrations.json` that a release raises "is okay", "or boolean or something".
3. Replacements are "mostly adding columns", and today the process "only switches tables as a limit".
4. The replicator's five functions can be replaced by a new one.
5. A person runs the replacement.
6. One reality is one call, and the three realities are replaced on the same day.
7. The side tables are created by "a generic replicator that is given which tables, schemas and names".
8. The replicator writes with its own code, by table name.
9. `_sync` and `_monitor` are read by the replicator.
10. There are triggers on the source tables that are not the Board's. They belong to one service that
    puts them back itself: "ignore it for now".
11. Whether the backup is ever used: not sure.
12. Undoing a replacement "should be possible if needed".
13. Old data on the Board between the replacement and the rebuild is acceptable for single minutes.
14. Source writes waiting about a minute during the rebuild is acceptable.
15. The source tables "might have foreign keys". Not checked on INT.
16. Developers are not told what is not built. Open work goes into a file for the owner only.
17. The names `serve_rebuild_request` and `rebuild_if_requested` are both "weird", and so is
    `rebuild_request`.
18. "i think you did way too much complex here."

## 4. What is in the repository

### 4.1 Committed by the other session: `4575d88`

"Restore the board at start after the source tables are replaced". It added:

- `board.missing_source_triggers()`, `board.create_missing_source_triggers()`, and the same two for the
  source indexes. Each creates only what is not there.
- `board.restore_on_source_tables()`: at every start of the database service it compared the triggers
  with the list, and when one was missing it created indexes and triggers, ran `ANALYZE`, and computed
  every flat row again.
- The table `board.rebuild_request` and a background rebuild job (`board.rebuild_next_eagles`), for a
  migration that wants every row computed again.
- A report in the service: every minute it counts missing triggers and indexes as two metrics.

With this, a replacement needed only a restart of the database service.

### 4.2 Committed by me: `1e19567`, not pushed

"Apply a migration again by a raised timesApplied; the restart repairs nothing". Because of points 1 and
2 of section 3, I replaced the comparison at start by a number:

- **Library (`packages/sql-migrations`):** a line of `migrations.json` may carry `timesApplied`. The
  library adds a column `times_applied` to Knex's state table. A start that finds a higher number in the
  file reverts that migration and applies it again.
- **`board_source_triggers/up.sql`:** it ends with `INSERT INTO board.rebuild_request`.
- **`board.restore_on_source_tables`:** it no longer compares or creates anything. It only does the
  rebuild when a row of `board.rebuild_request` is open.
- **Service:** the migrations and that rebuild are one transaction (they were two).
- **Report:** a trigger that is disabled counts as missing.
- **Tests and documents** for all of it.

With this, a replacement needs a release that raises `timesApplied` on `board_source_indexes` and
`board_source_triggers`.

The commit also holds the other session's corrections to `docs/03`, `docs/08`, `docs/09` and `docs/12`,
which I could not separate from mine.

### 4.3 Not committed, mine

- `docs/08-not-built.md` removed; its open items moved to `OWNER-TODO.md` (point 16).
- `board.restore_on_source_tables` renamed to `board.rebuild_if_requested`, with the service's names
  (`isBoardRebuilt`, "Board is rebuilt", "Board rebuild failed for reality") and the documents.

Checked after these: typecheck passes, 42 integration tests and 27 unit tests of the library and the
database service pass. The other session has its own uncommitted changes in other documents, the client
tests, `package.json` and `performance/README.md`. I did not touch those.

## 5. Where it became too complex, and what I would do

After a replacement, the Board needs three statements. They already exist and can be run by hand:

```sql
SELECT board.create_missing_source_indexes();
SELECT board.create_missing_source_triggers();
CALL board.rebuild();
```

Everything else is a way to have the service run them without a person. The parts that exist for that
today:

| Part | Why it is there | Needed? |
|---|---|---|
| `timesApplied` in the library, and the added column in Knex's table | So a release can say "apply this migration again" | Only if the Board step must be a release. It is the price of "by migrations". |
| `INSERT INTO board.rebuild_request` at the end of the trigger migration | The migration cannot call the rebuild itself: the rebuild function is created by a later migration | No. Reorder the migrations and let the migration rebuild itself. |
| `board.rebuild_request`, the table | A message from a migration to the service | No, for the same reason. |
| `board.rebuild_if_requested`, called by the service after the migrations | Reads that message and rebuilds | No. |
| The background rebuild job and `board.rebuild_next_eagles` | A migration that changes how rows are computed on a database in use. This has never happened. | No. Built for a case that does not exist yet. |
| `board_initial_build`, a migration of its own | The first fill of the flat table | It would merge into the trigger migration. |
| The report of missing triggers | Tells people the Board step was forgotten | Yes. It is the only thing that notices. |

Three ways from here, simplest first:

**A. A person runs the three statements after each replacement.** No release, no restart, nothing in the
service. To get there: revert `1e19567`, and remove the restore at start, the request table and the
background job from `4575d88`. The report stays. This is the least code. Its weakness is that a person
must remember, which the report covers.

**B. The trigger migration does it all, applied again by `timesApplied`.** Keep the number. Remove the
request table, `board.rebuild_if_requested`, the service's second step and the background job. Reorder so
the rebuild function exists before the triggers, and end `board_source_triggers/up.sql` with the
`ANALYZE` and the rebuild. `board_initial_build` goes. A replacement is then one raised number, and one
file shows everything that happens. No database has applied the migrations, so reordering is allowed now.

**C. Leave it as it is** and only settle the names.

My recommendation is B if the Board step should be a release, and A if a person running three statements
is acceptable. I would not keep C: it has two mechanisms (the number and the request table) doing one job.

To undo only my part: `git revert 1e19567`, and discard the uncommitted changes of 4.3. That returns to
"a restart repairs it by comparison".

## 6. The new replacement: designed, not written

One function, one transaction. It moves tables; it copies no rows.

1. Fail if a table of the list is missing on the side. Nothing is changed.
2. `SET LOCAL lock_timeout`, so a busy table fails the call instead of hanging.
3. `LOCK TABLE ... IN ACCESS EXCLUSIVE MODE` on every live table, in alphabetical order.
4. Save the definition and grants of the views on those tables, and drop the views. A view stays bound to
   the old table when the table moves.
5. Read the old table's owner and grants.
6. Drop the previous backup of the table.
7. `ALTER TABLE live.t SET SCHEMA backup`.
8. `ALTER TABLE side.t SET SCHEMA live`.
9. Give the new table the old owner and grants.
10. Create the views again.
11. Commit.

Before the call, whoever fills the side tables creates their indexes and runs `ANALYZE` on them, so the
new tables arrive with indexes and statistics.

Open before it can be written:

- **Foreign keys.** A foreign key is bound to the table like a view. If any exist, they must be saved,
  dropped and created again (`NOT VALID`, then `VALIDATE CONSTRAINT` after the commit). This query lists
  them; run it on INT with `'herd'` and with `'zoo'`:

  ```sql
  SELECT key.conrelid::regclass  AS table_with_the_key,
         key.conname             AS key_name,
         key.confrelid::regclass AS points_at
    FROM pg_constraint key
   WHERE key.contype = 'f'
     AND (key.conrelid  IN (SELECT oid FROM pg_class WHERE relnamespace = 'herd'::regnamespace)
       OR key.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'herd'::regnamespace));
  ```

- **Undoing a replacement.** Moving the backup back is the same call in the other direction. The old
  table still has the Board's triggers, so nothing looks missing, and the flat rows are wrong until a
  rebuild. Whatever way of section 5 is chosen must be done after an undo too.
- **Not in the design:** row security policies, column-level grants, materialized views.
- **`TRUNCATE` and refill instead of moving** was considered and rejected: the triggers stay, but the lock
  is long again, structure cannot change, and a rebuild is still needed.

None of this was run.

## 7. What is not known

- Whether the service's database user may create triggers and indexes on tables that come in.
- How long the rebuild holds source writes at real size. Measured by the other session at 200,000
  generated eagles on a developer machine: 40 to 54 seconds, before my change.
- Whether two pods that start together still behave since the migrations and the rebuild are one
  transaction.
- Who deploys or runs the Board step after a replacement, and how they know to.

## 8. How to check what is there

```
npm run typecheck
npm run db:test:up
npm run build:board-db
npx vitest run --config vitest.integration.config.ts packages/sql-migrations packages/board-db
npm run db:test:down
```

Two sessions share the test database on port 55433 and restart it under each other. To run alone, set
`HERD_TEST_DB_CONTAINER`, `HERD_TEST_DB_PORT` and `HERD_PG_URL` to a container and port of your own.

Where to read: `docs/03-board-db.md` section 4.6, `docs/12-changing-the-board-sql.md` section 6.1,
`OPEN_PRODUCTION_QUESTIONS.md` question 54, `OWNER-TODO.md`.

## Appendix: the replicator's functions

As the owner pasted them on 2026-12-31, from the schema `replications`. They are not in this repository.

How they call each other:

```
clone_and_backup_tables_and_views                            many tables, with views
clone_and_backup_tables_with_sync_and_monitor_from_schemas   many tables
  -> clone_and_backup_table_with_sync_and_monitor_from_schema   one name: table, _sync, _monitor
       -> clone_and_backup_table_from_schema                      one table: backup, drop, clone
            -> clone_table_between_schemas                          CREATE TABLE LIKE, INSERT SELECT
```

### `replications.clone_and_backup_tables_and_views`

```sql
CREATE OR REPLACE FUNCTION replications.clone_and_backup_tables_and_views(
    source_tables_names_in character varying[],
    dest_views_names_in character varying[],
    source_schema_name_template_in character varying,
    dest_schema_name_template_in character varying,
    backup_schema_name_template_in character varying,
    remove_old_backup_table_in boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
AS $function$
declare
    current_table_name varchar;
    current_view_name varchar;
    current_schema_views_creation_scripts varchar[];
    current_schema_view_creation_script varchar;
    current_table_success_logs varchar[];
    current_table_error_logs varchar[];
    success_logs varchar[];
    error_logs varchar[];
    current_log varchar;
    existing_backup_tables_that_cant_be_deleted boolean := true;
begin
    if not remove_old_backup_table_in then
        FOR current_table_name IN (select unnest(source_tables_names_in)) LOOP
            -- Check if backup table already exists
            if (exists(
                SELECT FROM information_schema.tables
                WHERE table_schema = backup_schema_name_template_in
                  and table_name = current_table_name
            )) then
                raise info 'Table % already exists on backup schema %',
                    current_table_name, backup_schema_name_template_in;
                existing_backup_tables_that_cant_be_deleted := false;
            end if;
        end loop;
    end if;

    if not existing_backup_tables_that_cant_be_deleted then
        raise exception E'\nThere are some old backup tables on the backup schema. \nYou may change backup schema name or add "true" as last parameter of function to remove all old backup tables\n\n';
    end if;

    EXECUTE 'CREATE SCHEMA IF NOT EXISTS ' || dest_schema_name_template_in
        || ' AUTHORIZATION parlament';
    EXECUTE 'CREATE SCHEMA IF NOT EXISTS ' || backup_schema_name_template_in
        || ' AUTHORIZATION parlament';

    current_schema_views_creation_scripts :=
        replications.get_views_creation_scripts(
            dest_schema_name_template_in, dest_views_names_in
        );

    FOR current_view_name IN (SELECT unnest(dest_views_names_in)) LOOP
        EXECUTE format(
            'DROP VIEW IF EXISTS %I.%I;',
            dest_schema_name_template_in,
            current_view_name
        );
        RAISE INFO 'View % in schema % was dropped if existed',
            current_view_name, dest_schema_name_template_in;
    END LOOP;

    FOR current_table_name IN (select unnest(source_tables_names_in)) LOOP
        select clone_results.success_logs, clone_results.error_logs
        into current_table_success_logs, current_table_error_logs
        from replications.clone_and_backup_table_with_sync_and_monitor_from_schema(
            source_schema_name_template_in,
            backup_schema_name_template_in,
            dest_schema_name_template_in,
            current_table_name,
            current_table_name,
            true
        ) as clone_results;

        success_logs = array_cat(success_logs, current_table_success_logs);
        error_logs = array_cat(error_logs, current_table_error_logs);
    END LOOP;

    FOR current_schema_view_creation_script IN (
        SELECT unnest(current_schema_views_creation_scripts)
    ) LOOP
        EXECUTE current_schema_view_creation_script;
        RAISE INFO 'View was recreated with script %',
            current_schema_view_creation_script;
    END LOOP;

    raise info E'\n\nSuccess logs:\n';
    FOR current_log in (select unnest(success_logs)) LOOP
        raise info '%', current_log;
    END LOOP;

    raise info E'\n\nError logs:\n';
    FOR current_log in (select unnest(error_logs)) LOOP
        raise info '%', current_log;
    END LOOP;
end
$function$
```

### `replications.clone_and_backup_tables_with_sync_and_monitor_from_schemas`

```sql
CREATE OR REPLACE FUNCTION replications.clone_and_backup_tables_with_sync_and_monitor_from_schemas(
    table_to_schema_map character varying[],
    source_schema_name_template character varying,
    dest_schema_name_template character varying,
    backup_schema_name_template character varying,
    remove_old_backup_table boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
AS $function$
declare
    current_table_name varchar;
    current_table_success_logs varchar[];
    current_table_error_logs varchar[];
    success_logs varchar[];
    error_logs varchar[];
    current_log varchar;
    existing_backup_tables_that_cant_be_deleted boolean := true;

begin

    if not remove_old_backup_table then
        FOR current_table_name IN (select unnest(table_to_schema_map)) LOOP
            -- Check if backup table already exists
            if (exists(SELECT FROM information_schema.tables
                WHERE table_schema = backup_schema_name_template and table_name = current_table_name))
            then
                raise info 'Table % already exists on backup schema %',
                    current_table_name, backup_schema_name_template;
                existing_backup_tables_that_cant_be_deleted := false;
            end if;
        end loop;
    end if;

    if not existing_backup_tables_that_cant_be_deleted then
        raise exception E'\nThere are some old backup tables on the backup schema.
 \nYou may change backup schema name or add "true" as last parameter of function to remove all old backup tables\n\n';
    end if;

    EXECUTE 'CREATE SCHEMA IF NOT EXISTS ' || dest_schema_name_template || ' AUTHORIZATION parlament';
    EXECUTE 'CREATE SCHEMA IF NOT EXISTS ' || backup_schema_name_template || ' AUTHORIZATION parlament';

    FOR current_table_name IN (select unnest(table_to_schema_map)) LOOP
        select clone_results.success_logs, clone_results.error_logs
        into current_table_success_logs, current_table_error_logs
        from replications.clone_and_backup_table_with_sync_and_monitor_from_schema(
            source_schema_name_template,
            backup_schema_name_template,
            dest_schema_name_template,
            current_table_name,
            current_table_name,
            true
        ) as clone_results;

        success_logs = array_cat(success_logs, current_table_success_logs);
        error_logs = array_cat(error_logs, current_table_error_logs);
    END LOOP;

    raise info E'\n\nSuccess logs:\n';
    FOR current_log in (select unnest(success_logs)) LOOP
        raise info '%', current_log;
    END LOOP;
    raise info E'\n\nError logs:\n';
    FOR current_log in (select unnest(error_logs)) LOOP
        raise info '%', current_log;
    END LOOP;

end $function$
```

### `replications.clone_and_backup_table_with_sync_and_monitor_from_schema`

```sql
CREATE OR REPLACE FUNCTION replications.clone_and_backup_table_with_sync_and_monitor_from_schema(
    source_schema_name_in character varying,
    backup_schema_name_in character varying,
    destination_schema_name_in character varying,
    table_name_in character varying,
    new_table_name_in character varying,
    remove_old_backup_table boolean DEFAULT false
)
RETURNS TABLE(success_logs character varying[], error_logs character varying[])
LANGUAGE plpgsql
AS $function$
declare
    current_source_table_path_for_log varchar;
    current_sync_table_name varchar;
    current_monitor_table_name varchar;
    new_sync_table_name varchar;
    new_monitor_table_name varchar;
    success_logs varchar[];
    error_logs varchar[];
    current_success_log varchar;
    current_error_log varchar;
begin
    current_source_table_path_for_log := source_schema_name_in || '.' || table_name_in;
    current_sync_table_name := table_name_in || '_sync';
    current_monitor_table_name := table_name_in || '_monitor';
    new_sync_table_name := new_table_name_in || '_sync';
    new_monitor_table_name := new_table_name_in || '_monitor';

    if (exists (
        SELECT FROM information_schema.tables
        WHERE table_schema = source_schema_name_in
          and table_name = table_name_in
    )) then
        -- clone current table
        select success_log, error_log
        into current_success_log, current_error_log
        from replications.clone_and_backup_table_from_schema(
            source_schema_name_in,
            backup_schema_name_in,
            destination_schema_name_in,
            table_name_in,
            new_table_name_in,
            remove_old_backup_table
        );

        if current_success_log is not null then
            success_logs = success_logs || current_success_log;
        end if;
        if current_error_log is not null then
            error_logs = error_logs || current_error_log;
        end if;

        -- clone sync table
        select success_log, error_log
        into current_success_log, current_error_log
        from replications.clone_and_backup_table_from_schema(
            source_schema_name_in,
            backup_schema_name_in,
            destination_schema_name_in,
            current_sync_table_name,
            new_sync_table_name,
            remove_old_backup_table
        );

        if current_success_log is not null then
            success_logs = success_logs || current_success_log;
        end if;
        if current_error_log is not null then
            error_logs = error_logs || current_error_log;
        end if;

        -- clone monitor table
        select success_log, error_log
        into current_success_log, current_error_log
        from replications.clone_and_backup_table_from_schema(
            source_schema_name_in,
            backup_schema_name_in,
            destination_schema_name_in,
            current_monitor_table_name,
            new_monitor_table_name,
            remove_old_backup_table
        );

        if current_success_log is not null then
            success_logs = success_logs || current_success_log;
        end if;
        if current_error_log is not null then
            error_logs = error_logs || current_error_log;
        end if;
    else
        error_logs = error_logs || ('Table ' || current_source_table_path_for_log || ' doesn''t exist')::varchar;
    end if;

    return query(select success_logs, error_logs);
end;
$function$
```

### `replications.clone_and_backup_table_from_schema`

```sql
CREATE OR REPLACE FUNCTION replications.clone_and_backup_table_from_schema(
    source_schema_name_in character varying,
    backup_schema_name_in character varying,
    destination_schema_name_in character varying,
    table_name_in character varying,
    new_table_name_in character varying,
    remove_old_backup_table boolean DEFAULT false
)
RETURNS TABLE(success_log character varying, error_log character varying)
LANGUAGE plpgsql
AS $function$
declare
    should_continue boolean := true;
    table_name_with_quotes varchar;
    table_new_name_with_quotes varchar;
    current_source_table varchar;
    current_dest_table varchar;
    success_log varchar;
    error_log varchar;
begin
    current_source_table := source_schema_name_in || '.' || table_name_in;
    current_dest_table := destination_schema_name_in || '.' || new_table_name_in;
    table_name_with_quotes := ('"' || table_name_in || '"') :: varchar;
    table_new_name_with_quotes := ('"' || new_table_name_in || '"') :: varchar;

    -- Check if the table exists on source schema
    if (exists(
        SELECT FROM information_schema.tables
        WHERE table_schema = source_schema_name_in
          and table_name = table_name_in
    )) then
        -- Check if backup table already exists
        if (exists(
            SELECT FROM information_schema.tables
            WHERE table_schema = backup_schema_name_in
              and table_name = new_table_name_in
        )) then
            if remove_old_backup_table then
                raise info 'Removing old backup table %',
                    backup_schema_name_in || '.' || new_table_name_in;

                -- Drop table if it exists from backup schema
                EXECUTE 'DROP TABLE IF EXISTS ' || backup_schema_name_in
                    || '."' || new_table_name_in || '"';
            else
                raise warning E'There''s an old backup table %\n',
                    backup_schema_name_in || '.' || table_name_in;
                raise info 'If you want old backup table to be removed add "true" as last parameter';
                should_continue := false;
            end if;
        end if;

        if should_continue then
            if (exists(
                SELECT FROM information_schema.tables
                WHERE table_schema = destination_schema_name_in
                  and table_name = new_table_name_in
            )) then
                -- Backup old dest tables if exists
                perform replications.clone_table_between_schemas(
                    destination_schema_name_in,
                    backup_schema_name_in,
                    table_new_name_with_quotes,
                    table_new_name_with_quotes
                );

                -- Drop table if it exists from destination schema
                EXECUTE 'DROP TABLE IF EXISTS ' || destination_schema_name_in
                    || '."' || new_table_name_in || '"';
            end if;

            -- Clone current table
            perform replications.clone_table_between_schemas(
                source_schema_name_in,
                destination_schema_name_in,
                table_name_with_quotes,
                table_new_name_with_quotes
            );

            success_log = (
                'Cloned table from ' || current_source_table
                || ' to ' || current_dest_table
            ) :: varchar;
        else
            raise exception E'\nThere are some old backup tables on the backup schema. \nYou may change backup schema name or add "true" as last parameter of function to remove all old backup tables\n\n';
        end if;
    else
        error_log = (
            'Table ' || current_source_table
            || ' doesn''t exist on source schema ' || current_source_table
        ) :: varchar;
    end if;

    RETURN QUERY (SELECT success_log, error_log);
END
$function$
```

### `replications.clone_table_between_schemas`

```sql
CREATE OR REPLACE FUNCTION replications.clone_table_between_schemas(
    source_schema_name_in character varying,
    destination_schema_name_in character varying,
    table_name_in character varying,
    new_table_name_in character varying
)
RETURNS void
LANGUAGE plpgsql
AS $function$
declare
    buffer text;
begin
    buffer := destination_schema_name_in || '.' || new_table_name_in;
    EXECUTE 'CREATE TABLE '
        || buffer || '(LIKE ' || source_schema_name_in || '.' || table_name_in
        || ' INCLUDING CONSTRAINTS INCLUDING INDEXES INCLUDING DEFAULTS)';
    EXECUTE 'INSERT INTO ' || buffer || '(SELECT * FROM '
        || source_schema_name_in || '.' || table_name_in || ')';
END $function$
```
