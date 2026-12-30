# Install the Board in an environment

This is the install in an environment whose database has no schema `board`. If the database has one, remove
it first (`04-remove.md`).

The install changes no source row. It creates the schema `board`, indexes on source tables where a lookup
has none, and three triggers on each source table.

## What the environment must have

- PostgreSQL 14 or newer, with PostGIS installed in the schema `public`.
- Hasura applies the migrations of this repository when its container starts.
- The database user that Hasura uses owns the source tables, or is a superuser. Creating a trigger and an
  index on a table needs that.
- The default transaction isolation is `read committed`.
- The replicator connects with the database user that Hasura uses, or with a member of that role.
  Its maintenance timer calls two Board functions, and only that role may use the schema `board`.

`checks/01-before-install.sql` verifies the first, third and fourth of these, and that every source table and column the Board
reads exists with a type it can use.

## The steps

Do them in this order. Each step has its own check; do not go on while a check fails.

### 1. The maintenance timer is off

The timer in the replicator calls two Board functions. They do not exist before the install, so the
timer must be off: the configuration switch `@@TIMER_SWITCH@@` is not `true` in this environment.

Check: the configuration of the replicator for this environment.

### 2. Run the check before the install

Run `checks/01-before-install.sql` on the database of the environment, with the database user that Hasura
uses. It only reads. It holds two queries.

Check: both queries return no rows. Every returned row names what is wrong. Nothing is installed while a
row is returned.

### 3. Deploy the commit that holds the migration folders

The @@COUNT@@ folders are in the Hasura migrations folder of the database `@@HASURA_DATABASE@@`. When the
commit is deployed, the new Hasura container applies them in order before it starts serving. Nobody runs a
command.

What happens in the database, and what it costs:

| Migration | Effect on the source tables |
|---|---|
| `board_source_indexes` | Creates each lookup index that is missing. Writes to that one table wait while its index is built. Reads continue. |
| `board_source_triggers` | Creates the triggers. Needs a short lock on each source table. |
| `board_initial_build` | Fills the flat table in one transaction. Writes to the source tables wait until it ends. Reads continue. Measured: 25 seconds for 213,613 rows. |
| `board_finish_build` | Creates the indexes of the flat table. Measured: 4 seconds for 213,613 rows. |
| The others | Create objects in the schema `board` only. No effect on source tables. |

Each of the four migrations in the first rows gives up after 30 seconds if it cannot get its lock, for
example while a long source transaction runs. Then that migration is rolled back as a whole, the new
Hasura container does not start, and the previous containers keep serving. The next container start
continues with the same migration. This needs no action.

Check: the new Hasura containers are running, and

```
hasura migrate status --database-name @@HASURA_DATABASE@@
```

shows every one of the @@COUNT@@ Board versions as present in the source and in the database. Add this
repository's usual Hasura CLI options for the environment (project folder, endpoint, admin secret).

### 4. Run the check after the install

Run `checks/02-after-install.sql`. It only reads.

Check: every row of its first result shows `ok = true`:

- @@TRIGGERS@@ source triggers are installed and enabled,
- the flat table has as many rows as `@@MAIN_TABLE@@`.

### 5. Turn the maintenance timer on

Set `@@TIMER_SWITCH@@` to `true` for the replicator in this environment and deploy that.

Check: run the queue query of `checks/02-after-install.sql` twice, one minute apart. The queue is empty,
or its oldest row in the second read is newer than in the first. `02-checks.md` explains the result.

## If a step fails

`06-problems.md` lists each failure with what it means and what to do. A failed migration never leaves
half of itself behind: it is one transaction.

## After the install

- The Board is not read by any service until a Board service is deployed. It can be tested as it is:
  source writes keep the flat rows current from the moment the triggers exist.
- To take the Board out again: `04-remove.md`.
