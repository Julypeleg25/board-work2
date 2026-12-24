# Board: questions about this repository

This document is a list of questions. Your task is to answer every one of them from this repository and its database, and to write the answers into one file. You change nothing. You install nothing. The answers decide how the Board is finished, so a wrong or guessed answer is worse than no answer.

## Rules

1. Read only. Do not edit, create, move or delete any file except the one answer file named below.
2. In the database run only SELECT and SHOW statements. Never INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, TRUNCATE, REFRESH, SET or LOCK.
3. Before you run any SQL, STOP and ask the owner: "Which database may I run read-only queries on?" Use only that database. Write its name and environment at the top of the answer file.
4. Never guess. Every answer must come from something you read or ran. Give the evidence with it: the file path and line numbers, or the exact SQL you ran and its exact output.
5. If you cannot find an answer, write NOT FOUND, and list every place you looked and every search you ran. Do not fill the gap with what is usual or likely.
6. If an answer needs a person (a decision, or knowledge that is not in the code), write NEEDS OWNER and write the exact question the owner must answer.
7. If a question has two possible readings, STOP and ask the owner which one is meant. Do not pick one.
8. Use this repository's real names in your answers (tables, columns, files, functions), written exactly as they are, including upper and lower case.
9. Do not shorten output. If a query returns 40 rows, write 40 rows.
10. Do not answer from memory of other projects. Only this repository and this database count.

## The names used in this document

This document uses the key names of the Board kit, for example `eagle`, `moose`, `fox`. The file `names.json` of the kit maps each key to the real table and column of this repository.

- When a question says `eagle`, it means the real table that your `names.json` gives for the key `eagle`. The same holds for every other key and for columns such as `eagle.mooseId`.
- If your `names.json` has no real name yet for a key that a question needs, do not guess the table. Write NEEDS OWNER for that question and ask: "Which table is the kit key <key>?"
- The keys of the source tables are: `eagle`, `moose`, `mooseEssence`, `otter`, `fox`, `owl`, `boar`, `wolf`, `hawk`, `elephant`, `hornet`, `preset`, `eaglePolicy`, `eagleScore`, `badger`.
- In this document these fifteen are called "the source tables".
- "The replicator" means the program that writes the data into the source tables. One known part of it is the function `upsertEntities` and the file `saveToDatabase.js`.

## The answer file

Write all answers into one new file: `docs/board-questions-answers.md`.

- Start the file with: the date, the database name and environment you used, and the commit hash of this repository (`git rev-parse HEAD`).
- Then one section per question, in the order of this document, with the same id as its heading (A1, A2, ...).
- Each section has exactly these four parts:
   Status: one of ANSWERED, NOT FOUND, NEEDS OWNER.
   Answer: the answer in one to five plain sentences.
   Evidence: file paths with line numbers and the quoted lines, or the SQL you ran and its full output.
   Notes: anything unclear, anything that surprised you, anything you could not check.
- End the file with a table of every question whose status is not ANSWERED: id, status, what is needed.
- Do not skip a question. A question you could not answer still gets its section.

When the file is complete, tell the owner the path of the file and the count of ANSWERED, NOT FOUND and NEEDS OWNER. Then stop.

## Part A: how the replicator writes

A1. List every file of the replicator that writes to a source table. For each: path, the function, and which source tables it writes.

A2. For each source table: which exact call writes rows (for example `bulkCreate`), and with which options? Quote the call with all its options.

A3. For each source table: what is the page size (rows per call)? Quote where the number is set. If it differs per table, give every table its own number.

A4. Is a transaction used? Search the replicator for `transaction`, `sequelize.transaction`, `BEGIN`, `COMMIT`, `ROLLBACK`.
   Answer for each write call: does it get a `transaction` option?
   If yes: where does the transaction begin and end, and what is inside one transaction: one page, several pages, one whole table, or several tables?
   If no transaction is passed anywhere: say so, and quote the write call to show it.

A5. Is an isolation level set anywhere? Search for `isolationLevel`, `ISOLATION LEVEL`, `REPEATABLE READ`, `SERIALIZABLE`, `default_transaction_isolation`. Quote every hit, or state that there is none.

A6. Quote the complete options with which the database connection of the replicator is created (the Sequelize constructor or the pool): host is not needed, but give dialect, pool size, `dialectOptions`, timeouts, `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`, and anything that runs a SET statement on connect.

A7. Search the whole repository for `session_replication_role`, `DISABLE TRIGGER`, `ENABLE TRIGGER`, `ALTER TABLE` and `TRUNCATE`. Quote every hit with its file and line. For each hit say whether it can run against a source table.

A8. For the update part of the write (`updateOnDuplicate` or `ON CONFLICT ... DO UPDATE`):
   Which columns are in the conflict target?
   Which columns are updated? Quote how the list is built.
   Is `updatedAt` in the list? Is `createdAt` in the list?
   Is a row that did not change still rewritten?

A9. Do not turn on SQL logging and do not run the replicator. Find in the code what one page becomes: one INSERT statement for the whole page, or several statements. State the Sequelize version from `package.json` and quote the code path that shows it. If you cannot prove it from code, write NOT FOUND.

A10. How are rows removed from a source table?
   Quote every delete call that can reach a source table.
   How does the replicator decide which rows to delete?
   Is a whole table ever emptied, dropped, renamed, or replaced by another table? Quote the code, or state that no such code exists and list what you searched for.

A11. In which order are the source tables written in one run? Are two tables ever written at the same time? Are two pages of the same table ever written at the same time? Quote the loop or the scheduler that shows it.

A12. `retryOnFailure(fn, 20)`:
   Quote the whole function.
   Which errors are retried: all, or only some?
   How long does it wait between tries?
   What happens after the last try fails: does the run stop, skip the page, skip the table, or crash the process?

A13. How often does the replicator run, and what starts it (a timer, a message, a schedule, a person)? Quote where that is set.

A14. Is there any other code in this repository, outside the replicator, that writes to a source table? Search every package for the real table names and model names. List each writer with file and line.

## Part B: versions

B1. For each source table: does it have a column for a version, a data version, an entity version, or a sequence? Give the real column names and types. Use this query, once per source table, with the real schema and table name:

```
SELECT column_name, data_type, udt_name, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = '<SCHEMA>' AND table_name = '<TABLE>'
 ORDER BY ordinal_position;
```

Paste the full output for every source table. This output is also the evidence for Part E.

B2. For each version column found in B1: where is its value written? Quote the code. When does the value change: on every run for every row, only for rows whose data changed, or only when a row is first created?

B3. The owner described the replicator as working with "one data version for the full table". Find the code that implements this and explain in plain sentences what it does, step by step, from the start of a run to its end. Quote the lines for each step.

B4. Does any column other than a version column change on every run even when the data is the same (for example `updatedAt`, a load time, a batch id)? Name each one and quote where it is set.

## Part C: the database

Run each statement and paste the exact output. Database extensions are not part of this task: do not list them, do not check which are installed or available, and do not propose any.

C1.
```
SELECT version();
```

C2.
```
SELECT name, setting, unit FROM pg_settings
 WHERE name IN ('max_connections', 'max_locks_per_transaction', 'default_transaction_isolation',
                'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout',
                'hot_standby', 'wal_level', 'session_replication_role',
                'jit', 'work_mem', 'maintenance_work_mem')
 ORDER BY name;
```

C3.
```
SELECT pg_is_in_recovery();
```

C4.
```
SELECT current_user, session_user, current_database();
```

C5. Are there read replicas of this database? Does any service read from a replica? Search the repository and the deployment files for a second database host, `replica`, `read`, `readonly`. Quote every hit, or state that there is none.

C6. Does a schema named `board` already exist, and does any Board object exist?
```
SELECT nspname FROM pg_namespace WHERE nspname = 'board';
```
```
SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'board' ORDER BY c.relkind, c.relname;
```

## Part D: the source tables

D1. For each source table, its kind (table, view, materialized view), its owner and its size:
```
SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, pg_get_userbyid(c.relowner) AS owner,
       c.reltuples::bigint AS estimated_rows, pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE (n.nspname, c.relname) IN (('<SCHEMA>', '<TABLE>') /* one pair per source table */)
 ORDER BY 1, 2;
```
`kind` is `r` for a table, `v` for a view, `m` for a materialized view, `p` for a partitioned table.

D2. For each source table, the exact number of rows:
```
SELECT count(*) FROM <SCHEMA>.<TABLE>;
```
If one count runs longer than 60 seconds, stop it, write the estimate from D1 instead, and say so.

D3. For every source that D1 shows as a view or a materialized view:
```
SELECT pg_get_viewdef('<SCHEMA>.<NAME>'::regclass, true);
```
Paste the full definition. Then name the base table or tables it reads from. For a materialized view also find and quote the code that refreshes it, and say when it runs and whether it uses CONCURRENTLY.

D4. Every trigger that already exists on a source table:
```
SELECT n.nspname AS schema, c.relname AS table_name, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE NOT t.tgisinternal
   AND (n.nspname, c.relname) IN (('<SCHEMA>', '<TABLE>') /* one pair per source table */)
 ORDER BY 1, 2, 3;
```

D5. Every index and every primary key or unique constraint on a source table:
```
SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes
 WHERE (schemaname, tablename) IN (('<SCHEMA>', '<TABLE>') /* one pair per source table */)
 ORDER BY 1, 2, 3;
```

D6. How many eagles point at one parent row. Run each statement that your `names.json` allows; for a key that is not mapped yet write NEEDS OWNER.
```
SELECT count(*) AS parents, max(n) AS most_eagles_on_one, round(avg(n), 1) AS average,
       percentile_disc(0.99) WITHIN GROUP (ORDER BY n) AS p99
  FROM (SELECT "<eagle.mooseId>" AS parent, count(*) AS n FROM <SCHEMA>.<eagle>
         WHERE "<eagle.mooseId>" IS NOT NULL GROUP BY 1) per_parent;
```
Run it three times: with `eagle.mooseId`, with `eagle.foxId`, with `eagle.otterId`. Paste the SQL you ran each time and its output.

D7. How many items the list columns hold:
```
SELECT max(cardinality("<wolf.preyIds>")) AS most, round(avg(cardinality("<wolf.preyIds>")), 1) AS average
  FROM <SCHEMA>.<wolf>;
```
Run it also for `wolf.hawkIds`, `elephant.eagleIds` and `eagle.attackableIds`. If a column is not an array type, do not change the query to make it run: write its type from B1 and write NEEDS OWNER.

D8. How many foxes point at one owl and at one boar (same shape as D6, on the table `fox`, with `fox.owlId` and then `fox.boarId`).

## Part E: column types

E1. From the output of B1, make one table for the columns below: key, real column name, data type. Do not run anything new.
   `eagle.pelt`, `eagle.connectedPlans`, `eagle.linkStatus`, `eagle.attackableIds`, `eagle.elephantIds`, `eagle.hornetIds`, `eagle.latestEventAt`
   `moose.pelt`, `moose.isRestricted`, `moose.isPrevented`, `moose.location`, `moose.essenceId`
   `badger.pelt`, `badger.ref`
   `wolf.preyIds`, `wolf.hawkIds`, `elephant.eagleIds`
For a key with no real column, write "no column found" and list what you searched for. Do not write a column that only looks similar without saying that it is your suggestion and needs the owner.

E2. Mark every column of E1 whose type is `json` or `xml`. These need a decision from the owner. Do not propose a fix.

## Part F: roles and migrations

F1. Which database role does each of these use? Give the role name and where it is configured (file and variable name, never a password): the replicator; the Hasura migrations; the existing service that reads the data.

F2. For each role of F1:
```
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
  FROM pg_roles WHERE rolname IN ('<ROLE>', '<ROLE>') ORDER BY 1;
```

F3. Hasura: which version (quote where it is set)? Where is the migrations folder? Quote the names of the three newest migration folders. How are migrations applied here: which command, run by whom or by which pipeline step?

F4. Does one Hasura migration run inside one transaction in this setup? Find the evidence in the configuration or in the Hasura version's documentation that is in the repository. If you cannot prove it, write NOT FOUND.

## Part G: scheduled work

The Board needs two small database calls to run on a timer. The owner has not decided what will run them. These questions only collect what exists.

G1. What already runs on a schedule in this repository or its deployment? Search for `cron`, `CronJob`, `schedule`, `setInterval`, `node-cron`, `agenda`, `bull`. List each one: what it does, how often, where it is defined.

G2. How is the software deployed (for example Kubernetes, Docker Compose, a plain server)? Quote the files that show it. How many copies of each service run at once?

## Part H: the existing service

The existing service will be replaced. These questions record what it returns today.

H1. Where does the existing service build the entity that it returns for one `eagle`? Give file and lines and quote the code.

H2. From that code, list every source table and every column that the entity reads. One row per column: table, column, how it is used (returned as it is, spread into the object, read as one property, used only in a condition).

H3. For `moose` only: is the whole `moose` object passed on, or are single properties read? Quote the code. If single properties: list each one.

H4. Can a board be selected by a campaign alone, with no fox, owl, boar, wolf, hawk, elephant or eagle id? Find where a selection is validated or built and quote it.

H5. Does the client or the existing service compare `updatedAt`, `version` or any version column to decide whether its copy of an entity is current? Search for those names in comparisons. Quote every hit, or state that there is none.

H6. Which lists can a board be filtered by, and from which table does each list come? Quote the code.

## Part I: anything else

I1. While answering, did you see anything in this repository that writes to, locks, rebuilds or replaces a source table in a way the questions above did not ask about? Describe it with file and line. If nothing: write "Nothing seen", and that is a valid answer.

I2. List every place where you were unsure what a question meant, even if you answered it.
