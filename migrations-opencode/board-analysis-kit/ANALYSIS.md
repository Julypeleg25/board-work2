# Board analysis: questions about this repository and its INT database

This document is a list of questions. Your task is to answer every one of them from this repository and its database, and to write the answers into one file. You change nothing. You install nothing. You fix nothing. The answers decide how the Board is deployed to production, so a wrong or guessed answer is worse than no answer.

## The rule about names. It comes before every other rule

The names in this repository are correct: the names of the tables and columns, the names in the existing Board migrations, and the names in the names file of the Board kit. They were reviewed and they are applied on INT.

1. Never rename anything. Never "fix" a name. Never edit the names file, a migration, or any other file to make a name match this document.
2. This document and its tools may expect a name that this repository does not have, or may not know a name that this repository has. That is a finding, not a mistake of this repository. Report it in full: what this document expects, what this repository has (in herd names), and where you saw it (file and line, or the query). Then go on with the next question.
3. If you believe a name in this repository has to change for any reason, do not change it. STOP, report it in full to the owner as in "How to ask", and wait. Only the owner decides, and the owner answers before anything is changed.
4. The tools of this kit follow the same rule: they read the names file as it is and never write to it.

## Rules

1. Read only. Do not edit, create, move or delete any file, except: the answer file, the folder `board-analysis-kit/out/` that the tool writes, and the file `board-analysis-kit/mask-allowed.json` when the owner tells you to.
2. In the database run only the queries this kit wrote into `board-analysis-kit/out/run/`, each exactly as it is. Each one is a single SELECT or SHOW. Never run INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, TRUNCATE, REFRESH, SET, LOCK, CALL, VACUUM or ANALYZE. Never call a function of the schema `board` yourself.
3. Never write SQL of your own and never edit a query, with one exception that is marked at the question: a query that holds the text `OTHER_NAME_HERE` or `ROLE_NAME_HERE`. There you replace that text, and nothing else.
4. If a query fails, copy the complete error into Evidence, with real names replaced. Do not repair the query, do not run a changed copy, do not try another query. Then go on with the next question, unless the question says STOP.
5. Never guess. Every answer comes from something you read or ran. Give the evidence with it.
6. If you cannot find an answer, write NOT FOUND, and list every place you looked and every search you ran. Do not fill the gap with what is usual or likely.
7. If an answer needs a person (a decision, access you do not have, knowledge that is not in the repository), write NEEDS OWNER and the exact question the owner must answer.
8. If a question has two possible readings, STOP and ask the owner which one is meant. Do not pick one.
9. Do not shorten output. If a query returns 40 rows, write 40 rows.
10. Do not answer from memory of other projects. Only this repository and this database count.
11. Never work on production. Use only the database the owner names in step 1.
12. Anything this document does not describe, or that you find unclear, is a STOP.

## How to ask

When this document says STOP: stop, do not try another way, and write to the owner in five parts.

1. Where you are: the step or the question id.
2. What you did: the exact command or query file, unchanged.
3. What happened: the complete output or error.
4. What you need: one exact question.
5. What you did not do: confirm that nothing was changed.

Then wait for the answer. In the chat with the owner you may use real names. In the answer file you may not.

## Herd names only

The answer file leaves this repository, and it leaves as photographs. It must contain herd names only, never a real name of this repository's data.

1. A herd name is a key of the Board kit, for example `eagle`, `moose`, `fox`, `eagle.otterId`. The names file maps each key to the real table and column.
2. Never write a real table name, column name, schema name of the source tables, model name, role name, host name, or a real word of the business domain. This holds everywhere in the answer file: in the answers, in quoted code, in query output, in file paths and in notes.
3. The queries of this kit already print herd names instead of real names wherever they can. Their output still goes through rule 5 below.
4. Never copy a query file of `out/run/` into the answer file: it holds real names. As evidence write "query D2 of the kit, unchanged" and the complete output.
5. Before any text that came from the database or from the code goes into the answer file, put it in a file inside `board-analysis-kit/out/` and run `node mask.mjs <names file> mask <that file>`. Copy what it prints. If it prints NOT CLEAN, replace the listed places by hand with the herd name, and add "(name replaced)".
6. The tool knows only the names of the names file. A real word that is not in the names file is yours to replace. Call it `unmapped1`, `unmapped2`, and so on, say in herd names what it is connected to (for example "a column of `eagle`"), and list it in Z3. Tell the owner the real word in the chat only.
7. Names that are not data of this repository are written as they are: objects of the schema `board` after masking, PostgreSQL names (for example `pg_class`), library and tool names, and file paths that contain no real name.
8. Values from the data are never written: no ids, no names of real things, no text from rows. Counts, types, times, true and false are fine.
9. Write every number of five digits or more twice: plain, and again with a comma between each three digits, for example `213609 (213,609)`. A photograph can change a digit; the second form shows it.
10. A system id is never written. Where a question compares two, write "same" or "different".

## The names used in this document

- When a question says `eagle`, it means the real table that the names file gives for the key `eagle`. The same holds for every other key and for columns such as `eagle.otterId`.
- "The names file" is the `names.json` of the Board kit that was used for the Board migrations of this repository.
- "The source tables" are the tables of these keys: `eagle`, `moose`, `mooseEssence`, `otter`, `fox`, `owl`, `boar`, `wolf`, `hawk`, `elephant`, `hornet`, `preset`, `eaglePolicy`, `eagleScore`, `badger`.
- "The installed kit" means the Board migrations that were applied to INT earlier. All of its objects are in the schema `board`.
- "The current kit" means the newer Board kit this analysis was built from. The installed kit is older and differs from it. Every difference is something to report, never something to repair.
- "The existing service" means the service that reads the data today and will be replaced.
- "The Board service" means the new service that reads `board.eagle_row`. It is not deployed.
- "The renamed column": the 17th Board migration of this repository renamed one column. In herd names the old name is `isBlocked` and the new name is `isPrevented`. The names file may hold it under the key `moose.isBlocked` or `moose.isPrevented`; both are accepted.

## The files of this kit

- `ANALYSIS.md`: this document.
- `render-analysis.mjs`: writes the queries with the real names of the names file.
- `mask.mjs`: replaces real names with herd names, and checks the answer file.
- `lib.mjs`, `expected-objects.json`: used by the two tools. Not for you to run or edit.

## Steps

Step 1. STOP and ask the owner these questions, and wait. Write the answers, without real names, at the top of the answer file.

1. "Which database may I run read-only queries on, and how do I connect to it?"
2. "May I also run read-only queries on a standby of that database? If yes, how do I connect to it?"
3. "Which file is the names file (`names.json`) that the Board migrations of this repository were made with?" Ask this only if `board-kit/names.json` does not exist, or if more than one `names.json` of the Board kit exists.
4. "Which exact command shows the Hasura migration status for that database?"

Step 2. Run the two self-tests, from the folder `board-analysis-kit/`:

```
node render-analysis.mjs --self-test
```

```
node mask.mjs --self-test
```

Each must print one line that begins with `SELF-TEST PASSED`. Any other output: STOP.

Step 3. Write the queries, from the folder `board-analysis-kit/`:

```
node render-analysis.mjs <path of the names file> out
```

It writes `out/run/` (one file per question marked [SQL]), `out/NAMES_REPORT.md` and `out/answers-skeleton.md`. If it prints STOP or NOT WRITTEN: do not write the missing queries yourself and do not add a name to the names file. STOP and ask the owner whether to go on without the listed questions. If the owner says go on, each of those questions gets the status NEEDS OWNER and the line the tool printed for it.

Step 4. Copy `out/answers-skeleton.md` to `docs/board-analysis-answers.md`. This is the answer file. It has one section for every question of this document. Do not remove or rename a section.

Step 5. Answer the questions in the order of this document, part A first. For a question marked [SQL], run the file `out/run/<id>.sql` on the database of step 1 and write its complete output. Each section has exactly these four parts:

   Status: one of ANSWERED, NOT FOUND, NEEDS OWNER.
   Answer: the answer in one to five plain sentences.
   Evidence: file paths with line numbers and the quoted lines, or "query <id> of the kit, unchanged" and its complete output. Herd names only.
   Notes: anything unclear, anything that surprised you, anything you could not check. Write "none" when there is nothing.

Step 6. Fill the table "Not answered" at the end of the answer file: every question whose status is not ANSWERED, with what is needed.

Step 7. Check the answer file, from the folder `board-analysis-kit/`:

```
node mask.mjs <path of the names file> check ../docs/board-analysis-answers.md
```

It must print one line that begins with `CHECK PASSED`. If it prints CHECK FAILED, correct the answer file and run it again. The output of a failed check shows real names: never copy it into the answer file. If a listed word is a real name and also an ordinary word that the answer file needs (for example a column that is really called "status"), STOP and ask the owner whether the word may stay. Only after a yes, add it to the JSON list in `board-analysis-kit/mask-allowed.json`, for example `["status"]`. After `Checked: no real names.` write how it was checked: the last line the tool printed.

Step 8. Tell the owner, in one message: the path of the answer file, the counts of ANSWERED, NOT FOUND and NEEDS OWNER, and every difference in names you reported in part A. Then stop. Do not commit anything: not the answer file, not the kit, not the folder `out/`.

## Part A: the names

The Board kit reads the source tables by the names in the names file. These questions record whether the names file, the catalog and the current kit agree. Nothing here is to be corrected by you.

A1. Copy the complete content of `out/NAMES_REPORT.md` as the evidence. It lists every key the current kit knows and the names file lacks, and every key the names file holds and the current kit does not know. For each listed key, say what you know about it from this repository (for example "the column does not exist in this repository"), or write "not known".

A2. [SQL] Every table and column of the names file, looked up in the catalog: does it exist, and does its type fit what the current kit expects? List every row that is not `found` and `ok`.

A3. [SQL] Every source table: its kind, its estimated row count, and how many of its columns the names file does not name.

## Part B: the installed kit

An older copy of the Board kit is applied to INT. These questions record exactly what is installed and how it differs from the current kit. The production deployment removes the installed kit and installs the current one, so every difference matters and none is to be repaired.

B1. [SQL] Every table, view, index and sequence of the schema `board`, compared with the current kit.

B2. [SQL] Every column of every table of the schema `board`, compared with the current kit.

B3. [SQL] Every constraint on the tables of the schema `board`, compared with the current kit.

B4. [SQL] Every index on the tables of the schema `board`, compared with the current kit.

B5. [SQL] Every function and procedure of the schema `board`, compared with the current kit by name and argument count. The same name does not mean the same body: the bodies are not compared.

B6. [SQL] Every trigger that calls a function of the schema `board`, or whose name begins with `board_`, on any table, compared with the current kit. State how many rows are `same` and list every other row.

B7. [SQL] Every lookup the current kit makes in a source table: is it served by an index, was that index made by the Board, and which options does the index have?

B8. [SQL] The indexes the Board made on the source tables, per table and index method.

B9. [SQL] Which change kinds are stored in the change log, how many rows of each, and is each kind one the current kit writes?

B10. [SQL] The change log by kind, operation, impact and source table. This query reads every row of the change log; if it runs longer than five minutes, cancel it, write that, and go on.

B11. [SQL] The size and age of the change log. Is anything deleting old rows? Compare `oldest` with `read_at`: the cleanup of the kit deletes rows older than one day.

B12. [SQL] Does the table `board.install_state` exist?

B13. [SQL] Run this only if B12 answered true; otherwise write "not run: the table does not exist" and the status ANSWERED. The row of `board.install_state`.

B14. [SQL] The count of eagles, the count of flat rows, and the eagles that are in one and not in the other.

## Part C: the renamed column

The 17th Board migration of this repository renamed a column from the herd name `isBlocked` to the herd name `isPrevented`. These questions record what exactly was renamed and whether the installed kit still works after it.

C1. Read the 17th Board migration of this repository (`up.sql` and `down.sql`). For each statement in it say, in herd names: which object it changes (the source table `moose`, the flat table `board.eagle_row`, a function, something else), and what it does. Say plainly which of these was renamed: the source column, the flat column, or both. Quote the statements with the names replaced; write the old name as `isBlocked` and the new name as `isPrevented`.

C2. [SQL] Before you run it: in the file `out/run/C2.sql` replace the text `OTHER_NAME_HERE` (it occurs twice) with the one real column name of the rename that the names file does NOT hold: if the names file holds the new name, write the old one, and the other way round. Replace nothing else. In the answer write only "the old name" or "the new name" for it. If C1 found that no source column was renamed, do not run it: write "not run" and why.

C3. [SQL] Before you run it: replace `OTHER_NAME_HERE` (it occurs twice) in `out/run/C3.sql` exactly as in C2. Which functions of the installed kit use the old name and which use the new name? A function that still uses a source column name that no longer exists fails every time it runs: state clearly whether C2 and C3 together show such a function.

C4. Does the names file hold the old name or the new name of the renamed column, and under which key (`moose.isBlocked` or `moose.isPrevented`)? Do not change it either way. Report only.

C5. Was a 17th migration, or any other migration after the Board migrations, applied that changes a source table the Board reads? List each such migration by its position (for example "the 17th") and say in herd names what it changes.

## Part D: the sync queue

A source change is normally written to the flat row inside the same transaction. It is put into `board.eagle_sync_queue` instead when it cannot be. On 2026-12-13 the INT queue held 10 to 13 rows and nothing was emptying it. These questions find out why eagles are queued.

D1. [SQL] The columns of the queue table. The installed kit may lack columns the current kit has (for example `queue_reason`); the next queries are written so that they still run.

D2. [SQL] The queue now: rows, eagles, oldest and newest row, failed attempts. Write `read_at`.

D3. [SQL] The queue by reason. If the installed kit has no reason column, the output says so; then the reason must come from D6.

D4. [SQL] One row per queued eagle, numbered, with no id: does the eagle still exist, when was its flat row last written, how many elephants list it, how many elephants does it list. State how many of the queued eagles have at least one elephant on either side.

D5. [SQL] The functions of the installed kit that name the queue table or call the function that queues.

D6. [SQL] The bodies of the functions of D5. Save the complete output to `out/D6-output.txt`, run `node mask.mjs <names file> mask out/D6-output.txt`, and work from what it prints. Quote in full every function of 80 lines or fewer. For a longer function quote every line that names the queue table or the queueing function, with the 15 lines before and after it. Then answer in plain sentences: in exactly which cases does the installed kit put an eagle into the queue? List every case you can see in the code, and for each case whether it writes a warning to the database log and with which text.

D7. [SQL] The limit above which one statement is queued instead of synced at once, if it is set in the database.

D8. Run the queries D2 and D3 a second time, at least ten minutes after the first time, and write both outputs with their `read_at`. Did the row count go down between the two reads? If it did, something empties the queue.

D9. [SQL] Are the extensions `pg_cron` and `pg_stat_statements` available and installed?

D10. Are there warnings that begin with `board:` in the database log of INT since the oldest queued row (D2)? If you can read the database log, quote every distinct warning text once with its count, with ids and real names replaced. If you cannot read the database log, write NEEDS OWNER with the question: "Please search the INT database log for lines that contain 'board:' and give me each distinct text and its count."

D11. Search every package and every deployment file of this repository for a caller of `board.sync_queued_eagles` or `board.delete_expired_change_log_rows` (a service, a script, a cron job, a Hasura cron trigger). List each by file and line, or state that there is none and list what you searched for.

## Part E: the Board migrations in Hasura

E1. In the Hasura migrations folder of this repository: list every migration folder that belongs to the Board, in order, with its version number and its name with real words replaced. For each one say whether it has an `up.sql` and a `down.sql`. State the count. Also give the highest version number of any migration in the folder, and whether any migration that is not a Board migration has a version number above the first Board migration.

E2. Run the command the owner gave in step 1 for the Hasura migration status. Paste the rows of the Board migrations with real words replaced. For each, state the two status columns exactly as shown. This command only reads. If the owner gave no command, write NEEDS OWNER.

E3. [SQL] A second source for E2: Hasura's own record of applied migrations. It is in Hasura's metadata database, which may be another database than the one of step 1; if the query fails with "does not exist", write the error and write NOT FOUND. Do not search for the table in another way.

E4. Is any Board migration applied to an environment other than INT? Quote a record in this repository that shows it, or write NEEDS OWNER with the question "Which environments have received Board migrations?".

## Part F: elephants and eagles

The link between an elephant and an eagle is stored twice: `elephant.eagleIds` on the elephant (an array) and `eagle.elephantIds` on the eagle (a JSONB value). The Board reads the ids from one and the call signs from the other.

F1. [SQL] The types of the four columns involved. If `eagle.elephantIds` is not `jsonb`, or `elephant.eagleIds` is not an array type, do not run F2 to F6: write the types and NEEDS OWNER for each.

F2. [SQL] What the eagle side holds: how many eagles have a JSON array, another JSON value, or NULL, and the count of links.

F3. [SQL] What the elephant side holds, and the count of links.

F4. [SQL] Links that the elephant has and the eagle does not.

F5. [SQL] Links that the eagle has and the elephant does not.

F6. [SQL] Eagles whose two sides differ, and how many of those are in the sync queue right now.

F7. Which code writes `elephant.eagleIds` and which code writes `eagle.elephantIds`? Are the two written in the same database transaction, one after the other in separate transactions, or by different parts of the system? Quote the code with the names replaced.

## Part G: the timeline

The Board service stops reading changes when the database's timeline changes. INT reported timeline 3610 in a photograph, which is unusually high. These questions read it exactly, twice.

G1. [SQL] The timeline from two sources, with the time of the read and the time the server started. Write the timeline in both number forms of rule 9 even if it has fewer than five digits, and also in words.

G2. [SQL] The timeline history files in the WAL folder: how many, and when the newest was written. This needs a privileged role; if the query fails, write the complete error and NOT FOUND.

G3. Run G1 a second time, at least 24 hours after the first time, and write both outputs. If you cannot wait, write the first output, and write NEEDS OWNER with the question "Please let me run query G1 again on <the date of the next day>." Did the timeline change between the two reads?

G4. Is the INT database a managed database service, a cluster with an automatic failover tool, or a single server? Search the deployment files and infrastructure files of this repository. Quote what you find with names replaced, or write NEEDS OWNER.

## Part H: the primary, the standby and the Board service's role

H1. [SQL] On the primary: the settings that matter to the Board.

H2. [SQL] On the primary: is a synchronous standby configured?

H3. [SQL] On the primary: how many standbys are connected and how far behind are they? If the role may not read this view, write the error or the empty output, and say which role you used by its purpose.

H4. [SQL] On the standby, only if the owner allowed it in step 1; otherwise NEEDS OWNER. Is it in recovery, and which timeline does it report? State whether it equals the timeline of G1.

H5. [SQL] Run it on the primary and, if allowed, on the standby. Write only whether the two results are the same or different. Never write the value.

H6. [SQL] On the standby, if allowed: the timeline the WAL receiver reports.

H7. [SQL] On the standby, if allowed: the recovery end timeline.

H8. [SQL] On the standby, if allowed: its settings.

H9. [SQL] Ask the owner: "Which database role will the Board service use?" Replace `ROLE_NAME_HERE` (every occurrence) in `out/run/H9.sql` with that role name and nothing else. May the role call what the Board service needs? If the owner does not know the role yet, write NEEDS OWNER.

H10. How does a failover happen here: what promotes the standby (a tool, a managed database service, a person), and which address do services use afterwards? Search the deployment files. Quote what you find, or write NEEDS OWNER with the question for the database administrator.

## Part I: the existing service

Until the Board service is live, something must call the queue drain and the change-log cleanup every few seconds and every hour. The plan is a small part inside the existing service. These questions record what that part would have to fit into.

I1. Which file is the entry file of the existing service (the file its start command runs)? Quote the start command and the lines of the entry file that start the server, with names replaced.

I2. How does the existing service connect to the primary database? Name the library, the file that creates the connection or pool, the pool size, and any statement timeout. Describe the database user by its purpose, not its name. Is it the same user that Hasura uses for the migrations? Answer yes, no, or NEEDS OWNER, with the configuration lines that show it (names and values of secrets replaced).

I3. [SQL] Replace `ROLE_NAME_HERE` (every occurrence) in `out/run/I3.sql` with the database user of the existing service from I2, and nothing else. What may this user do with the Board? List every row that is not `true`.

I4. [SQL] Replace `ROLE_NAME_HERE` (every occurrence) in `out/run/I4.sql` as in I3. Is this user a superuser, and may it act as the owner of the Board schema and of the source tables?

I5. Does the existing service already run anything on a timer or a schedule (setInterval, setTimeout loops, a cron library, a queue worker, a scheduler module)? Search the whole service. List each by file and line with what it does in one sentence, or state that there is none and list what you searched for.

I6. How many pods (replicas) of the existing service run in INT and in production? Quote the deployment files. If it is set outside this repository, write NEEDS OWNER.

I7. How does the existing service shut down: does it handle a termination signal, and does it close its database connections? Quote the code.

I8. How does the existing service read its configuration (environment variables, a config file, a config service)? Quote one example of a boolean switch, with names replaced.

## Part J: the Hasura deployment

The production Board migrations are applied by the Hasura container itself when it starts. These questions record exactly how Hasura is built, started and replaced here.

J1. Which Hasura image and version does each environment run? Quote the Dockerfile or the deployment file. State whether the image is a `cli-migrations` image.

J2. How do the migrations and the metadata get into the container: are they copied into the image, or mounted? Give the paths inside the container, and the values of `HASURA_GRAPHQL_MIGRATIONS_DIR` and `HASURA_GRAPHQL_METADATA_DIR` if they are set.

J3. List every environment variable that is set for the Hasura container whose name begins with `HASURA_GRAPHQL_`, per environment. Write names only for secrets; write the values for these if they are set: `HASURA_GRAPHQL_MIGRATIONS_SERVER_TIMEOUT`, `HASURA_GRAPHQL_MIGRATIONS_SERVER_PORT`, `HASURA_GRAPHQL_DISALLOW_INCONSISTENT_METADATA`, `HASURA_GRAPHQL_ENABLE_CONSOLE`. For each of those four that is not set, write "not set".

J4. Is Hasura's metadata database the same database as the database of the source tables? Quote the configuration that shows it (names of the variables, not their values). Give the name of the database source in the Hasura metadata (for example `default`).

J5. The startup, liveness and readiness checks of the Hasura pod, per environment: for each, quote every number (initial delay, period, timeout, failure threshold). Then state, per environment, how many seconds a starting Hasura pod is given before it is killed and restarted. Show the calculation. If a check is not defined, say so. If the values for production are not in this repository, write NEEDS OWNER for production.

J6. How many Hasura pods run per environment, and how is a new version rolled out (strategy, max surge, max unavailable, autoscaling)? Quote the deployment files. Can two new Hasura pods start at the same moment?

J7. How does a pushed commit reach INT, and how does it reach production: which pipeline, which steps, which approvals? In which order do these happen: the new Hasura container starts, the existing service is deployed? Quote the pipeline steps with names replaced.

J8. Does the Hasura metadata of this repository name anything of the schema `board`: a tracked table, a relationship, a permission, a function, an event trigger, a cron trigger, an action? Search the metadata folder for the schema name. List each by file and line, or state that there is none.

J9. [SQL] The triggers on each source table: the Board's, Hasura's event triggers, and all others.

J10. Does this repository hold a way to start Hasura and a database locally (for example a compose file)? Give the file. Do not start it.

## Part K: how the source tables are written

Every Board trigger is a statement trigger. PostgreSQL's logical replication does not fire statement triggers when it applies changes, and TRUNCATE and a table swap do not fire these triggers either. These questions find every way a source table is written.

K1. [SQL] Are there logical replication subscriptions on this server and in this database?

K2. [SQL] Per source table: is it written by a subscription, and is it read by a publication?

K3. [SQL] Per source table: how many rows were inserted, updated and deleted since the statistics were last reset.

K4. For each source table: which code, job or outside system writes it? Search this repository for every writer (an ORM model, a raw statement, a bulk load, a Hasura mutation, an import job). List per herd table: the writer by file and line, and the way it writes (single rows, bulk statements, COPY, TRUNCATE and reload, replacing the table). If a source table is written from outside this repository, write NEEDS OWNER with the question "What writes `<herd table>` and how?".

K5. Does any code or job TRUNCATE a source table, drop and recreate one, or rename a new table into its place? Search for it. List each by file and line, or state that there is none and list what you searched for.

## Part L: the name the client sends

L1. In the client of this repository that shows the board: which name does it send for the board filter on the renamed column, in herd names `isBlocked` or `isPrevented`? Quote the line with real words replaced.

L2. In the GraphQL schema of the existing service: under which of the two names does the filter or field of the renamed column appear? Quote the line with real words replaced.

## Part M: what else uses the Board

The production deployment removes the schema `board` on INT and creates it again. Anything outside the schema that reads it would break at that moment.

M1. [SQL] Views outside the schema `board` that read it.

M2. [SQL] Functions outside the schema `board` whose body names it.

M3. [SQL] The tables and views of the schema `board`: explicit grants, and whether the user of your session may act as their owner.

M4. [SQL] How the Board tables are read and written: scans, inserts, updates, deletes since the statistics were reset.

M5. Search every package of this repository, outside the Hasura migrations folder and outside `board-analysis-kit/` and `board-kit/`, for code that reads or writes the schema `board`. List each by file and line, or state that there is none and list what you searched for.

## Part N: what the triggers cost

N1. [SQL] Does the database count function calls?

N2. [SQL] The calls and times of the Board functions. If N1 answered `none`, the output is empty: write that.

## Part Z: closing

Z1. While answering, did you see anything that changes the schema `board`, or that writes to `board.eagle_row`, `board.change_log` or `board.eagle_sync_queue`, other than the Board migrations? Describe it with file and line. If nothing: write "Nothing seen".

Z2. List every place where you were unsure what a question meant, even if you answered it.

Z3. List every `unmapped` name you used, with what it is connected to in herd names.

Z4. List every query that failed, by its id, and every query you changed under rule 3, by its id and which text you replaced (not the value).

Z5. List everything in this repository that differs from what this document expected and that you did not change: names, objects, counts. Write "none" if there is nothing.
