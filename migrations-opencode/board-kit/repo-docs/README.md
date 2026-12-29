# The Board database layer

The Board keeps one flat row per row of `@@MAIN_TABLE@@` in the table `board.eagle_row`, with everything a
board filters, groups and sorts by already joined in. Statement triggers on the source tables keep the flat
rows current. A change log tells readers what changed. A queue holds the rows that could not be written
inside the source transaction.

Everything is in the database schema `board`. It is installed by @@COUNT@@ Hasura migrations, which Hasura
applies by itself when its container starts.

Each reality has its own database and its own Hasura, and every Hasura applies the same migration folders.
Every document here describes one reality in one environment: an install, a check, a change or a removal is
done for each reality, and the timer switch `@@TIMER_SWITCH@@` has one value for each reality.

## The files in this folder

| File | Read it when |
|---|---|
| `01-install.md` | You install the Board in an environment that does not have it |
| `02-checks.md` | You want to know whether an installed Board is healthy |
| `03-change-a-migration.md` | A Board migration has to change |
| `04-remove.md` | The Board has to come out of an environment |
| `05-reference.md` | You need to know what a table, trigger or function is for |
| `06-problems.md` | Something failed: a Hasura pod does not start, the queue grows, rows look wrong |
| `install-report.md` | You want to know what was done in the install of this repository, and by whom |
| `checks/01-before-install.sql` | Run before an install. Reads only |
| `checks/02-after-install.sql` | Run after an install and at any time later. Reads only |

## The migration folders, in apply order

@@FOLDERS@@

## The three rules

1. Nobody edits the SQL of a migration folder by hand. The folders are written by the tool in `board-kit/`
   from its templates and its names file. A change is made in the template and rendered again
   (`03-change-a-migration.md`).
2. Hasura applies a migration once and records it. It never runs a `down.sql` by itself. Every down is run
   by a person with the Hasura CLI.
3. Something must call the queue drain and the change-log cleanup. Today that is the maintenance timer in
   the replicator (`05-reference.md`, "The maintenance timer"). If it is off, queued rows stay out
   of date and the change log grows.
