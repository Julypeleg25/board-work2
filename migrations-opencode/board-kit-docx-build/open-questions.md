# Board: open questions about this repository

This document is a list of questions. Your task is to answer every one of them from this repository and its database, and to write the answers into one file. You change nothing. You install nothing. The answers decide how the Board is finished, so a wrong or guessed answer is worse than no answer.

## Rules

1. Read only. Do not edit, create, move or delete any file except the one answer file named below.
2. In the database run only SELECT and SHOW statements. Never INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, TRUNCATE, REFRESH, SET or LOCK.
3. Before you run any SQL, STOP and ask the owner: "Which database may I run read-only queries on?" Use only that database. Part D also needs a standby: ask separately whether you may query it.
4. Never guess. Every answer must come from something you read or ran. Give the evidence with it: the file path and line numbers, or the exact SQL you ran and its exact output.
5. If you cannot find an answer, write NOT FOUND, and list every place you looked and every search you ran. Do not fill the gap with what is usual or likely.
6. If an answer needs a person (a decision, or knowledge that is not in the code), write NEEDS OWNER and write the exact question the owner must answer.
7. If a question has two possible readings, STOP and ask the owner which one is meant. Do not pick one.
8. Do not shorten output. If a query returns 40 rows, write 40 rows.
9. Do not answer from memory of other projects. Only this repository and this database count.

## Herd names only

The answer file leaves this repository. It must contain herd names only, never a real name of this repository's data.

1. A herd name is a key of the Board kit, for example `eagle`, `moose`, `fox`, `eagle.otterId`. The file `names.json` of the kit maps each key to the real table and column.
2. Never write a real table name, column name, schema name of the source tables, model name, or a real word of the business domain. This holds everywhere in the answer file: in the answers, in quoted code, in SQL, in query output, in file paths and in notes.
3. Before you write a line into the answer file, replace every real name in it with its herd name. This includes the SQL you ran: write it with the herd names in angle brackets, for example `"<eagle.otterId>"`, exactly as this document writes it.
4. If a quoted line of code or a file path contains a real name, replace only that word with its herd name and add "(name replaced)" after the quote.
5. If something real has no herd name in `names.json`, do not write its real name. Call it `unmapped1`, `unmapped2`, and so on, say in herd names what it is connected to (for example "a column of `eagle`"), and write NEEDS OWNER with the question: "Which herd name does unmapped1 get?" Tell the owner the real name in the chat only, never in the file.
6. Names that are not data of this repository are written as they are: everything in the schema `board` (for example `board.eagle_row`, `board.change_log`), PostgreSQL names (for example `pg_class`), library and tool names, and file paths that contain no real name.
7. Values from the data are never written: no ids, no names of real things, no text from rows. Counts, types, true and false are fine.
8. When the file is complete, search it once more for every real name in `names.json`. If one is found, replace it. Write at the end of the file: "Checked: no real names", and how you checked.

## The names used in this document

- When a question says `eagle`, it means the real table that your `names.json` gives for the key `eagle`. The same holds for every other key and for columns such as `eagle.otterId`.
- `<SCHEMA>` means the real schema of the source tables. In SQL you run, use the real schema. In the answer file, write `<SCHEMA>`.
- "The source tables" are the tables of these keys: `eagle`, `moose`, `mooseEssence`, `otter`, `fox`, `owl`, `boar`, `wolf`, `hawk`, `elephant`, `hornet`, `preset`, `eaglePolicy`, `eagleScore`, `badger`.
- "The Board kit" means the Board migrations that were applied here earlier. All of its objects are in the schema `board`.
- "The existing service" means the service that reads the data today and will be replaced.
- "The Board service" means the new service that reads `board.eagle_row`.

## The answer file

Write all answers into one new file: `docs/board-open-questions-answers.md`.

- Start the file with: the date, the environment you used (for example INT; not the host and not the database name), and the commit hash of this repository (`git rev-parse HEAD`).
- Then one section per question, in the order of this document, with the same id as its heading (A1, A2, ...).
- Each section has exactly these four parts:
   Status: one of ANSWERED, NOT FOUND, NEEDS OWNER.
   Answer: the answer in one to five plain sentences.
   Evidence: file paths with line numbers and the quoted lines, or the SQL you ran and its full output. Herd names only.
   Notes: anything unclear, anything that surprised you, anything you could not check.
- End the file with a table of every question whose status is not ANSWERED: id, status, what is needed.
- Do not skip a question. A question you could not answer still gets its section.

When the file is complete, tell the owner the path of the file and the count of ANSWERED, NOT FOUND and NEEDS OWNER. Then stop.

## Part A: eagles without an otter

The Board builds the lists a user can filter by (otters, fangs, tangles, tangle reasons) only from eagles that have an otter. An eagle with no otter is shown on the board but adds nothing to these lists. These questions decide whether that is right.

A1. How many eagles have no otter id?
```
SELECT count(*) AS eagles,
       count(*) FILTER (WHERE "<eagle.otterId>" IS NULL) AS without_otter_id
  FROM <SCHEMA>.<eagle>;
```

A2. How many eagles have an otter id that points to no otter?
```
SELECT count(*) AS eagles_with_missing_otter
  FROM <SCHEMA>.<eagle> e
 WHERE e."<eagle.otterId>" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM <SCHEMA>.<otter> o WHERE o."<otter.id>" = e."<eagle.otterId>");
```
If the two columns have different types, do not add a cast to make it run: write both types and write NEEDS OWNER.

A3. Is the otter id of an eagle required? Give the nullability of `eagle.otterId` and say whether a foreign key to `otter` exists.
```
SELECT is_nullable FROM information_schema.columns
 WHERE table_schema = '<SCHEMA>' AND table_name = '<eagle>' AND column_name = '<eagle.otterId>';
```
```
SELECT count(*) AS foreign_keys_from_eagle_to_otter
  FROM pg_constraint
 WHERE contype = 'f' AND conrelid = '<SCHEMA>.<eagle>'::regclass AND confrelid = '<SCHEMA>.<otter>'::regclass;
```

A4. In the existing service: find the code that builds the lists a board can be filtered by. Does an eagle with no otter add its fang, its tangle and its tangle reason to those lists? Quote the query or the code that decides it (inner join, outer join, or no join at all).

A5. In the existing service: is an eagle with no otter shown on a board at all? Quote the code that decides it.

## Part B: the Board kit that is already applied

An earlier copy of the Board kit was applied to this database. The kit changed since. These questions record exactly what is installed, so the update can be written.

B1. Every table, index and sequence in the schema `board`:
```
SELECT c.relname, c.relkind, c.reltuples::bigint AS estimated_rows
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'board' AND c.relkind IN ('r', 'i', 'S', 'v', 'm')
 ORDER BY c.relkind, c.relname;
```

B2. Does the table `board.change_log_cleanup` exist? Answer yes or no from the output of B1. If yes:
```
SELECT count(*) FROM board.change_log_cleanup;
```

B3. Every column of every table in the schema `board`:
```
SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'board'
 ORDER BY table_name, ordinal_position;
```

B4. Every function in the schema `board`, with a fingerprint of its body:
```
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments, md5(p.prosrc) AS body_md5
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'board'
 ORDER BY 1, 2;
```
Do not paste the function bodies: they contain real names.

B5. Which change kinds are stored in the change log, and how many rows of each?
```
SELECT kind, count(*) FROM board.change_log GROUP BY kind ORDER BY kind;
```
If the column is not named `kind`, do not guess another column: write the columns from B3 and write NOT FOUND.

B6. The size and age of the change log and of the sync queue:
```
SELECT count(*) AS change_rows, min(changed_at) AS oldest, max(changed_at) AS newest FROM board.change_log;
```
```
SELECT count(*) AS queued_rows, min(queued_at) AS oldest FROM board.eagle_sync_queue;
```

B7. Is the initial build marked as complete, and how many flat rows exist?
```
SELECT * FROM board.install_state;
```
```
SELECT count(*) FROM board.eagle_row;
```

B8. Every Board trigger on a source table. Write each table as its herd name.
```
SELECT c.relname AS table_name, t.tgname, t.tgenabled, p.proname AS function_name
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_proc p ON p.oid = t.tgfoid
  JOIN pg_namespace pn ON pn.oid = p.pronamespace
 WHERE NOT t.tgisinternal AND pn.nspname = 'board'
 ORDER BY 1, 2;
```
If a trigger name contains a real name, replace that part with the herd name and add "(name replaced)".

B9. In the Hasura migrations folder of this repository: list every migration folder that belongs to the Board kit, in order, with its full folder name. For each one say whether it has an `up.sql` and a `down.sql`. If a folder name contains a real name, replace that word.

B10. Which of the folders of B9 are recorded as applied in this database? Find where this Hasura version stores the applied migrations (quote the documentation or configuration in the repository that shows it), then read it with a SELECT and paste the rows of the Board migrations. If you cannot find where it is stored, write NOT FOUND.

B11. Is any Board migration applied to an environment other than the one you queried? This cannot be read from one database: write NEEDS OWNER with the question "Which environments have received the Board kit, and which copy?", unless the repository holds a record of it, which you then quote.

## Part C: the Board service and the initial build

The initial build fills `board.eagle_row` for every eagle and writes nothing to `board.change_log`. A Board service that is already running is therefore not told about it, and keeps showing what it had until it is restarted.

C1. Is the Board service deployed in any environment today? Search the deployment files. Quote what you find, or state that there is none and list what you searched for.

C2. In the deployment pipeline, in which order do these two happen: applying the Hasura migrations, and starting or restarting the services? Quote the pipeline steps.

C3. Can the pipeline restart one service after the migrations step? Quote the step that would do it, or state that no such step exists.

C4. When a migration is undone (`down`), who runs it and how: a pipeline step, or a person with the Hasura CLI? Quote the evidence, or write NEEDS OWNER.

## Part D: the primary and the standby

The Board service reads boards from a standby and reads changes from the primary. It compares the two by system id and timeline. Run D1 to D3 on the primary. Run D4 to D6 on the standby, only if the owner allowed it; otherwise write NEEDS OWNER for each.

D1. On the primary:
```
SELECT pg_is_in_recovery() AS is_in_recovery,
       (SELECT system_identifier::text FROM pg_control_system()) AS system_id,
       ('x' || substr(pg_walfile_name(pg_current_wal_insert_lsn()), 1, 8))::bit(32)::bigint AS timeline,
       pg_current_wal_insert_lsn()::text AS insert_lsn;
```
Write `system_id` as "same as D4" or "different from D4" only, not the number.

D2. On the primary, the settings that decide how fast a standby reports a new timeline:
```
SELECT name, setting, unit FROM pg_settings
 WHERE name IN ('checkpoint_timeout', 'max_wal_size', 'wal_level', 'synchronous_commit',
                'synchronous_standby_names', 'max_wal_senders')
 ORDER BY name;
```
If `synchronous_standby_names` holds a host name, write "set" or "empty" instead of the value.

D3. On the primary: how many standbys are connected, and how far behind are they?
```
SELECT state, sync_state, pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS replay_lag_bytes, replay_lag
  FROM pg_stat_replication;
```
If the role may not read this view, paste the error or the empty output and say which role you used (by its purpose, for example "the role of the Hasura migrations", not its name).

D4. On the standby:
```
SELECT pg_is_in_recovery() AS is_in_recovery,
       (SELECT system_identifier::text FROM pg_control_system()) AS system_id,
       (SELECT timeline_id FROM pg_control_checkpoint()) AS checkpoint_timeline,
       pg_last_wal_replay_lsn()::text AS replay_lsn;
```
State whether `checkpoint_timeline` equals `timeline` of D1.

D5. On the standby, a second source for the timeline:
```
SELECT received_tli, status FROM pg_stat_wal_receiver;
```
```
SELECT min_recovery_end_timeline FROM pg_control_recovery();
```
Paste both outputs, or the error of each.

D6. On the standby:
```
SELECT name, setting, unit FROM pg_settings
 WHERE name IN ('hot_standby', 'hot_standby_feedback', 'max_standby_streaming_delay',
                'checkpoint_timeout', 'statement_timeout')
 ORDER BY name;
```

D7. With the role that the Board service will use (ask the owner which one; describe it by its purpose, not its name): may it call the functions the service needs?
```
SELECT has_function_privilege(current_user, 'pg_control_system()', 'EXECUTE') AS control_system,
       has_function_privilege(current_user, 'pg_control_checkpoint()', 'EXECUTE') AS control_checkpoint,
       has_function_privilege(current_user, 'pg_last_wal_replay_lsn()', 'EXECUTE') AS replay_lsn,
       has_function_privilege(current_user, 'pg_current_snapshot()', 'EXECUTE') AS current_snapshot,
       has_function_privilege(current_user, 'pg_current_wal_insert_lsn()', 'EXECUTE') AS insert_lsn,
       has_schema_privilege(current_user, 'board', 'USAGE') AS board_schema;
```
If you cannot connect as that role, write NEEDS OWNER.

D8. How does a failover happen here: what promotes the standby (a tool, a managed database service, a person), and what address do services use afterwards? Search the deployment files. Quote what you find, or write NEEDS OWNER.

D9. Has a failover ever been done in the environment you queried? The timeline of D1 answers part of it: a timeline above 1 means at least one promotion. State the number and what it means. Do not promote anything yourself.

## Part E: elephants and eagles

The link between an elephant and an eagle is stored twice: `elephant.eagleIds` on the elephant and `eagle.elephantIds` on the eagle. The Board reads the ids from one and the call signs from the other. These questions check whether the two always agree.

E1. The types of the two columns:
```
SELECT table_name, column_name, data_type, udt_name
  FROM information_schema.columns
 WHERE table_schema = '<SCHEMA>'
   AND (table_name, column_name) IN (('<elephant>', '<elephant.eagleIds>'), ('<eagle>', '<eagle.elephantIds>'));
```
Write the two rows with herd names. If either column is not an array type, do not run E2 and E3 and do not rewrite them: write NEEDS OWNER.

E2. Links that the elephant has and the eagle does not:
```
SELECT count(*) AS only_on_elephant
  FROM <SCHEMA>.<elephant> el
 CROSS JOIN LATERAL unnest(el."<elephant.eagleIds>") AS linked(eagle_id)
  LEFT JOIN <SCHEMA>.<eagle> e ON e."<eagle.id>"::text = linked.eagle_id::text
 WHERE e."<eagle.id>" IS NULL
    OR NOT (el."<elephant.id>"::text = ANY (SELECT unnest(e."<eagle.elephantIds>")::text));
```

E3. Links that the eagle has and the elephant does not:
```
SELECT count(*) AS only_on_eagle
  FROM <SCHEMA>.<eagle> e
 CROSS JOIN LATERAL unnest(e."<eagle.elephantIds>") AS linked(elephant_id)
  LEFT JOIN <SCHEMA>.<elephant> el ON el."<elephant.id>"::text = linked.elephant_id::text
 WHERE el."<elephant.id>" IS NULL
    OR NOT (e."<eagle.id>"::text = ANY (SELECT unnest(el."<elephant.eagleIds>")::text));
```

E4. Which code writes `elephant.eagleIds` and which code writes `eagle.elephantIds`? Are they written in the same transaction, in the same run, or by different parts? Quote the code with the names replaced.

E5. In the existing service: from which of the two columns does it read the elephants of an eagle? Quote the code.

## Part F: the lookup queries

The Board service keeps three GraphQL queries from the existing service: `bankEagleIds`, `eagleIdsByMooseCode` and `eaglePlanningNames`. The owner confirmed that they are used. The names here are the Board's own; the existing service may name them differently. `eagleIdsByMooseCode` takes a list of eagle ids and a text, and returns the ids whose moose code contains the text. These questions record how.

F1. For each of the three: find it in the existing service under its real name and give its herd name from this list. If you cannot match one, write NOT FOUND and list the queries you considered as `unmapped1`, `unmapped2`.

F2. For each of the three: quote its input type and its output type from the GraphQL schema, with the names replaced.

F3. For each of the three: who calls it? Search every package of this repository. List each caller by file path and line, with the names replaced.

F4. For each of the three: is there a limit on how many ids it accepts or returns? Quote the code, or state that there is none.

## Part G: anything else

G1. While answering, did you see anything that changes the schema `board`, or that writes to `board.eagle_row`, `board.change_log` or `board.eagle_sync_queue`, other than the Board kit? Describe it with file and line. If nothing: write "Nothing seen", and that is a valid answer.

G2. List every place where you were unsure what a question meant, even if you answered it.

G3. List every `unmapped` name you used, with what it is connected to in herd names.
