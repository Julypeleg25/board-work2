# 010. A replacement of the source tables is repaired by a release, not by the running service

**Status:** in force.
**Applies to:** the migrations `board_source_index_and_trigger_lists`, `board_source_indexes`, `board_maintenance` and
`board_source_triggers`; `sql/migrations.json`; the source tables report of the database service
(`SourceTablesReport`).

## The decision

The source tables are replaced about once a month: the old tables go, and new ones take their names. The
Board's triggers go with the old tables, and so can the indexes it created.

The running service does not put them back, and neither does a restart. **After every replacement a release
raises `timesApplied` of `board_source_indexes` and `board_source_triggers` in `sql/migrations.json`, each by one, and
is deployed.** Its start reverts the two migrations and applies them again. That creates the missing indexes and the
triggers, and the last step of `board_source_triggers` computes every flat row again under the lock of the initial
build.

While it runs, the service only reports. Every minute it counts the expected triggers that are not on their
table or do not fire always, and the lookups that no index serves. It sets two metrics and logs an error while either
count is above 0.

## Why

**What is done to the source tables is written in a migration and asked for in the file.** The service does
not work out from what it finds in the database what it should create there. Every change it makes to
tables it does not own is one a person committed and reviewed (decision 009).

**A replacement can come with a new structure.** New tables may have other columns. Only a release knows
the SQL that fits them. A service that put the old triggers back by itself would connect the new tables to functions
that read columns which are gone.

**The repair is the same path as the first install.** The two migrations, with the build inside the second, are what
a new database runs. There is no second way to reach a correct Board that could differ from the first.

## The price

- **From the replacement until that release is deployed, no change of the replaced tables reaches the flat table.**
  Boards show the data as it was. The service stays ready and reports the missing triggers.
- **The start of that release holds source writes** for a full pass over the eagles, like a first install
  (decision 001).
- **The release must start after the replacement.** One that starts before it works on the old tables, and the
  database then remembers the new numbers. After the replacement the numbers must be raised again.
- **A release that does not match the new tables fails its start,** and nothing is applied in that reality. When the
  replacement changed columns the Board reads, the same release holds the migrations that fit them.
- **The database user needs rights on the new tables.** The replacement does not copy grants.

## What breaks if you change it

- **Creating the missing triggers from the running service:** after a replacement with a new structure,
  the old trigger functions fail on the first write, and they fail the writer (decision 004, "What is not
  guarded").
- **Putting the triggers back without a rebuild:** every source change made between the replacement and the
  repair is missing from the flat table, and nothing syncs those eagles until something else changes them.
- **Taking the `ANALYZE` step out of `board_source_triggers`:** tables that were just created and filled have
  no statistics, and the rebuild runs many times longer while it holds source writes.
- **Raising only one of the two numbers:** without `board_source_triggers` the triggers stay missing. Without
  `board_source_indexes` the lookups that lost their index scan whole tables, in the rebuild and in every trigger.
- **Forgetting the release:** nothing repairs it. The report, with its metrics and its log line, is the only sign.

More: `docs/03-board-db-migrations-and-jobs.md` 4.6, and `docs/07-monitoring-and-repair.md` sections 5
and 6.
