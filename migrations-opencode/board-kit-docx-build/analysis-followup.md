# Board analysis: follow-up

This message continues the Board analysis you did with `board-analysis-kit/`. Your answer file `docs/board-analysis-answers.md` reached the owner only as a damaged copy. Some answers could not be read, and some question numbers in the copy did not match the questions of the kit. This message asks for those answers again, and for a few new reads.

The owner removed the Board from INT on 2026-12-15 and installed it again with the Board migrations of this repository. So everything your first file says about the installed kit, the sync queue and the change log describes the old installation. Part 2 reads the new one.

Read this whole message before you do anything.

## Rules

Every rule of `board-analysis-kit/ANALYSIS.md` still holds. The most important ones:

1. Herd names only. Write every table, column, schema, service, package, file, role, host and business word in herd names, exactly as the part "Herd names only" of `ANALYSIS.md` says. No real name may appear in the file you write, not in an answer, not in a quote, not in an error text, not in a path.
2. The names in this repository are correct. Never rename or "fix" a name, and never edit the names file or a migration. Where something does not match, report it in full and go on. If you believe a name must change: STOP, report it in full, and wait for the owner's answer.
3. Read only. In the database run only the queries in `board-analysis-kit/out/run/`, each exactly as it is. Change nothing in the repository except the files this message names.
4. Git: only commands that read (`git status`, `git branch -a`, `git log`, `git show`, `git ls-tree`). No fetch, pull, checkout, switch, stash, commit or push.
5. Do not guess. If you cannot answer, write NOT FOUND or NEEDS OWNER with the exact question for the owner. If anything in this message is unclear: STOP and ask, in the five parts of "How to ask".
6. A query that fails: paste the complete error with names replaced. Do not repair it and do not run another query in its place.

## The file you write

Write one new file: `docs/board-analysis-answers-2.md`. Do not change `docs/board-analysis-answers.md`.

- Plain text. Do not encode it, compress it, or add a checksum. No Base64.
- ASCII only. Lines of at most 100 characters, so that a photograph of the file can be read.
- One section per question, in the order of this message, in this exact form:

```
## K1
Question: <the first sentence of the question, copied from ANALYSIS.md>
Status: ANSWERED | NOT FOUND | NEEDS OWNER
Answer: ...
Evidence: ...
Notes: ...
```

- The line `Question:` is required. It shows that the answer belongs to the question of the kit with this id. Take the question text from `board-analysis-kit/ANALYSIS.md`, not from memory.
- For the sections of part 1 below: copy your answer from `docs/board-analysis-answers.md` if it answers exactly the question that `ANALYSIS.md` has under this id. If it answers something else, or you are not sure, answer the question again from the start.
- Numbers of five digits or more are written twice, as before, for example `213609 (213,609)`.

## Part 1: answers needed again

Write a section for each of these ids. They are listed by importance.

1. K1, K2, K4, K5. How the source tables are written. For K1 and K2 paste the output rows. For K4 give one line per herd table: what writes it and how (single rows, bulk statements, COPY, TRUNCATE and reload, replacing the table), or NEEDS OWNER if it is written from outside this repository.
2. J1, J2, J3, J4, J5, J6, J7, J8. The Hasura deployment. For J5 quote every number of the startup, liveness and readiness checks and show the calculation of the seconds a starting pod is given. If a value is not in this repository, write NEEDS OWNER for exactly that value and answer the rest.
3. I2, I3, I4, I5, I6, I7. The existing service. If you do not have the database user for I3 and I4, STOP and ask the owner for it; never write it into the file.
4. M1, M2, M3, M4, M5. What else uses the Board. Run the queries again; do not copy the first answers.
5. N1 and N2. Run the queries again.
6. Z1, Z2, Z3, Z4, Z5.

## Part 2: new reads

Write a section for each of these. Run every query again now; do not copy a first answer.

1. B1, B2, B3, B4, B5, B6. The installed kit against the current kit. For each: the count of rows that are "same", and every other row pasted in full.
2. B9, B11, B13, B14. The change log and the build of the new installation.
3. D1, D2, D3. The queue of the new installation: its columns, its rows, and the rows by reason. Write `read_at`.
4. D8. Run `out/run/D2.sql` and `out/run/D3.sql` once more, at least ten minutes after item 3, and write both outputs with their `read_at`.
5. G3. Run `out/run/G1.sql` again, but only if at least 24 hours have passed since 2026-12-14T10:19:32Z. Write the new output and whether the timeline is still 3610.
6. E1 and E3. The Board migration folders of this checkout, and Hasura's record. Then one table with a line per version: the version number, whether Hasura's record holds it and with which value, whether a folder with this version exists in this checkout. Include every version that is on one side only. Version numbers are not names; write them as they are.
7. E2. The owner gives you the command for the Hasura migration status. If you do not have it: STOP and ask "Which exact command shows the Hasura migration status for the INT database?". Paste the rows of the Board migrations with both status columns exactly as shown.

## Check before you report

Run this command inside `board-analysis-kit/`. It is one line; put the path of the names file in place of `<names file>` and change nothing else:

```
node -e "const {execFileSync:x}=require('child_process'),f='../docs/board-analysis-answers-2.md';const m=x('node',['mask.mjs',process.argv[1],'mask',f],{encoding:'utf8'});console.log(m===require('fs').readFileSync(f,'utf8').split('\r').join('')?'SAME: no real name found':'DIFFERENT: a real name is in the file')" <names file>
```

- It must print exactly `SAME: no real name found`.
- If it prints `DIFFERENT`, or an error that holds `NOT CLEAN`: a real name is in your file. Replace it by hand with its herd name and run the command again. An error text shows real names on the screen only; never copy it into the file.
- If it prints any other error: STOP and report it.
- The tool knows only the names of the names file. Read the file once more yourself for real words the tool cannot know: business words, file names, role names, host names, people.

Add this as the last line of the file, only after the check passed:

```
Checked: no real names.
```

## What you report

- The path of the new file.
- The count of sections by status: ANSWERED, NOT FOUND, NEEDS OWNER.
- Every id of part 1 where your first answer had answered another question than the one in `ANALYSIS.md`.
- Every question for the owner, listed once.

Do not commit and do not push.
