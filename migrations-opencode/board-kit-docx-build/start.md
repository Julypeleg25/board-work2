# Board install: start here

This document is the whole task description. It comes with one more document, BOARD_KIT_2_FILES.docx. Both are in the root of this repository.

BOARD_KIT_2_FILES.docx is not for reading. It holds every file of the Board kit as text, each with a checksum. Part 1 of this document turns it into the folder `board-kit/` with a small tool. Do not copy files out of that document by hand, and do not retype anything from it.

## Your task

Replace the earlier Board database layer of this repository with the new one, and install it on the INT database. First do Part 1 of this document. Then follow `board-kit/INSTRUCTIONS.md` from its first line to its last, in order, without skipping anything.

All SQL is already written. You do not write SQL and you do not edit SQL. Your work is: unpack the kit, take the names from the earlier install, run the tool, put the migrations, the documents and the maintenance timer in place, undo the earlier Board on INT, let Hasura install the new one, check it, and report.

## The rules, in short. The full rules are in `board-kit/INSTRUCTIONS.md` and they decide

1. Never write or edit SQL. In `board-kit/` the only file you edit is `names.json`.
2. The names this repository uses today are correct. Never rename or "fix" one. The only change is one key of the names file, which the instructions describe. Anything that does not match the kit is reported, not changed.
3. Never guess anything: not a name, not a command, not an option, not a database, not a file.
4. Nothing happens silently. Everything goes into the report, with the reason.
5. Work only on the INT database the owner named.
6. Before every command that changes the database, and before every commit and push, show the owner exactly what will run or be committed, and wait for a yes.
7. When the instructions say STOP: stop, write down what happened, ask the owner in the five parts that "How to ask" in `board-kit/INSTRUCTIONS.md` describes, and wait. Do not try another way. Before the kit is unpacked, a STOP means: show the owner the exact command and its complete output, and wait.
8. Anything the instructions do not describe, or that you find unclear, is a STOP.

## Part 1. Unpack the kit

Do these six steps in order, in the repository root.

Step 1. Check that these two files are in the repository root: `BOARD_KIT_1_START.docx` (this document) and `BOARD_KIT_2_FILES.docx`. If one is missing: STOP. Then look for a folder `board-kit` in the repository root. It is the kit of the earlier install, and its file `names.json` is needed later. If it exists, rename it to `board-kit-previous`; do not delete it and do not change anything in it. If a folder `board-kit-previous` already exists: STOP. If there is no folder `board-kit`, write that down for the report and continue.

Step 2. Run `node --version`. The version must be 18 or higher. If `node` is missing or older: STOP.

Step 3. Create the file `unpack.mjs` in the repository root. Its content is the text between the two marker lines below: every line, exactly as written, in the same order, including empty lines and the spaces at the start of lines. Do not copy the two marker lines themselves. Do not change, shorten, reformat or "improve" anything. The file has {{UNPACK_LINES}} lines.

----- BEGIN unpack.mjs (do not copy this line) -----

```
{{UNPACK}}
```

----- END unpack.mjs (do not copy this line) -----

Step 4. Check the file. Run:

```
node unpack.mjs
```

The output must be exactly these two lines:

```
UNPACK FAILED: give exactly one argument: the path of BOARD_KIT_2_FILES.docx
Nothing was written. STOP and show this output to the owner.
```

These two lines are the expected result of this check only; here they do not mean STOP. Any other output (for example a syntax error) means the file is not an exact copy: delete `unpack.mjs`, do step 3 again once, and if the output is still different: STOP.

Step 5. Unpack. Run:

```
node unpack.mjs BOARD_KIT_2_FILES.docx
```

The output must be exactly this one line:

```
{{SUCCESS_LINE}}
```

Any other output: STOP. Do not repair anything, do not create a file of the kit yourself, do not edit `unpack.mjs` to make it pass. The tool writes nothing unless every file matches its checksum, so after a failure there is no `board-kit` folder.

If your tools cannot use the .docx file at all, ask the owner for the plain text of BOARD_KIT_2_FILES.docx saved as `BOARD_KIT_2_FILES.txt` (UTF-8), and run `node unpack.mjs BOARD_KIT_2_FILES.txt` instead. The expected output is the same.

Step 6. Check the result. The folder `board-kit/` must hold exactly these: `INSTRUCTIONS.md`, `NAMES.md`, `names.json`, `names.herd.json`, `render.mjs`, the folder `templates/` with {{TEMPLATE_FOLDERS}} folders inside it, each holding `up.sql` and `down.sql`, the folder `repo-docs/` with seven .md files, and the folder `replicator/` with one file. If anything is missing or extra: STOP. Leave `unpack.mjs` and the two .docx files where they are until the instructions tell you to clean up; never add them to a commit.

From here on, never edit any file in `board-kit/` except `names.json`.

## Part 2. Before you start the install

1. Read these files completely, in this order, before you run anything else:
   1. `board-kit/INSTRUCTIONS.md`
   2. `board-kit/NAMES.md`
   3. `board-kit/repo-docs/01-install.md`, `04-remove.md` and `06-problems.md`. They still hold placeholders such as @@COUNT@@; the tool fills them in later.
2. Ask the owner these three questions and wait for the answers. Write the answers at the top of the report.
   1. "Which database is the INT database for this task, and how do I connect to it with the database user that Hasura uses?"
   2. "Which client do I use to run SQL scripts and single queries on it?"
   3. "Which exact form of the Hasura CLI command does this repository use against INT: the project folder, the endpoint and the admin secret options?"
3. Start with step 1 of `board-kit/INSTRUCTIONS.md`.

## Where things are

- The earlier Board migrations in the Hasura migrations folder are not your model. Do not copy from them and do not edit them. The instructions say when they are undone and when they are deleted.
- Paths that begin with `docs/` (for example the report `docs/board/install-report.md`) are relative to the repository root.
- Commands that begin with `node render.mjs` are run inside `board-kit/`.

## You are done when

1. Every step of `board-kit/INSTRUCTIONS.md` has been run, or a STOP was reached and reported.
2. `docs/board/install-report.md` exists with all 14 sections that step 16 lists, each one filled in or marked "none" or "not run" with the reason. Write into its section "Files" that the kit was unpacked from BOARD_KIT_2_FILES.docx and copy the one output line of Part 1, step 5.
3. You told the owner, in one message: whether the install passed its checks, whether the maintenance timer is on for INT, and every point that is still open.

Do nothing after that unless the owner asks. Later work on the Board follows the documents in `docs/board/`, and each is done only on the owner's request.
