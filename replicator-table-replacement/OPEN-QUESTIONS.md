# Replacing the source tables: the new function and what is open

This folder is separate from the Board's code. It holds a function for the replicator, its test, and the
questions that must be answered before it is used. Nothing in `packages/` or `docs/` depends on it.

| File | What it is |
|---|---|
| `replace_tables.sql` | The function `replications.replace_tables`. |
| `replace-tables.integration.spec.ts` | Its test. It uses the Board's test database and migrations. |
| `vitest.config.ts` | Runs only that test. |

## What the function is for

The replicator fills new tables on the side, then puts them in the place of the live tables. Today two
functions in the database do that: `replications.clone_and_backup_tables_and_views` and
`replications.clone_and_backup_tables_with_sync_and_monitor_from_schemas`. They copy every row twice under a
lock, and the new table loses the grants of the old one.

`replications.replace_tables` is meant to take their place. It moves the tables and copies no rows. One call
is one transaction: every table is replaced, or nothing changed. What it carries over, what it does not, and
when it fails are written at the top of `replace_tables.sql`.

## How to run the test

From the repository root, with the disposable test database running (`npm run db:test:up`):

```
npx vitest run --config replicator-table-replacement/vitest.config.ts
```

It is not part of `npm run test:integration`.

**What was run:** the 10 tests pass on the test database, with one small table. Nothing else was run: not
INT, not real sizes, not two replacements at the same time.

## Questions

### 1. Where do the functions live, and how did they get there?

The owner, 2026-12-31: "the functions were in the db in every db in every schema".

- **Not known:** whether that means one copy in the schema `replications` of each database, called with the
  schema names as arguments, or a copy inside every schema. The five functions that were pasted are all
  named `replications.…` and call each other by that name, which fits the first.
- **Why it matters:** the file creates the function in `replications` only. If every schema holds its own
  copy, the file must be installed once for each schema.
- **Not known either:** whether a source file of the existing functions exists anywhere, or the database is
  the only copy; and whether their bodies are the same in every database.

### 2. Who installs the new function, and in which databases?

Nothing in this repository installs it. It must be run once in each database where tables are replaced.

### 3. Does anything expect the side table to stay on the side?

Today the side table is copied, so it is still in the side schema afterwards. The new function moves it, so
it is gone from there.

### 4. Do the real tables have foreign keys?

A foreign key of another table that referenced a replaced table is pointed at the new table and comes back
`NOT VALID`. Someone must then run `ALTER TABLE ... VALIDATE CONSTRAINT` after each replacement.

- **Not known:** whether any exist. The query on INT was not run:

  ```sql
  SELECT conrelid::regclass AS referencing_table, conname, confrelid::regclass AS referenced_table
    FROM pg_constraint
   WHERE contype = 'f' AND (connamespace = 'herd'::regnamespace OR confrelid::regclass::text LIKE 'herd.%');
  ```

- If there are none, that part of the function can be removed.

### 5. Do the real tables have any of these?

The function does not carry them over to the new table:

- grants on single columns;
- row-level security and its policies;
- a sequence that a column owns (`serial` or `GENERATED ... AS IDENTITY`).

And it fails when a materialized view reads a replaced table.

### 6. Triggers of other services

The function drops every trigger from the table that goes to the backup, the Board's and all others. It
creates none on the new table. Today's functions carry no trigger over either, since they copy only rows.

- The owner, 2026-12-31: the other triggers belong to one service that puts them back when they are missing.
- **Why they are dropped from the backup:** a trigger there still calls the function of its owner. The
  Board's functions could then not be removed while a backup exists.
- **Not known:** whether that other service is disturbed when its triggers are gone from the backup table.

### 7. The schema owner

Today's functions create a missing schema with `AUTHORIZATION parlament`. The new one creates it without
an owner clause, so it belongs to whoever runs the function.

### 8. The lock timeout

The new function waits at most 30 seconds for a lock unless another value is given, and then fails with
nothing changed. Today's functions wait without limit. Is 30 seconds right for the replicator?

### 9. Which database user runs it?

It must be allowed to move the tables between the three schemas, to change the owner of the new table to
the old owner, and to grant on it. Not known: which user runs today's functions, and whether it may do
these.

### 10. The Board after a replacement

Not a question about the function, but about the order of the whole operation: after the tables are
replaced, the Board follows nothing until the release that raises `timesApplied` of `board_source_indexes`
and `board_source_triggers` is deployed. Who deploys it, and can it be the last step of the replacement?
This is question 54 in `OPEN_PRODUCTION_QUESTIONS.md`.
