# Board install: start here

This document is the whole task description. It comes with one more document, BOARD_KIT_2_FILES.docx. Both are in the root of this repository.

BOARD_KIT_2_FILES.docx is not for reading. It holds every file of the Board kit as text, each with a checksum. Part 1 of this document turns it into the folder `board-kit/` with a small tool. Do not copy files out of that document by hand, and do not retype anything from it.

## Your task

Install the Board database layer on the INT database of this repository. First do Part 1 of this document. Then follow `board-kit/INSTRUCTIONS.md` from its first line to its last, in order, without skipping anything.

All SQL is already written and reviewed. You do not write SQL and you do not edit SQL. Your work is: unpack the kit, find the actual names of the source tables and columns, write them into `board-kit/names.json`, run the tool, apply what it writes, check it, and report.

## The rules, in short. The full rules are in `board-kit/INSTRUCTIONS.md` and they decide

1. Never write or edit SQL. The only file you edit is `board-kit/names.json`.
2. Never guess anything: not a name, not a meaning, not a JSON key, not a command, not a database. Use the actual names of this repository exactly as the database shows them, camelCase included.
3. Never change or leave out anything silently. Everything goes into the report, with the reason. Everything that has to be adapted, corrected or added is asked first, in full, and recorded in the adaptations register.
4. When the instructions say STOP: stop, write down what happened, ask the owner in the five parts that "How to ask" in `board-kit/INSTRUCTIONS.md` describes, and wait. Do not try another way. Before the kit is unpacked, a STOP means: show the owner the exact command and its complete output, and wait.
5. Work only on the INT database the owner named. Never on production.
6. Touch nothing else in the repository: no application code, no other migrations, no Hasura metadata.
7. Anything the instructions do not describe, or that you find unclear, is a STOP.

## Part 1. Unpack the kit

Do these six steps in order, in the repository root.

Step 1. Check that these two files are in the repository root: `BOARD_KIT_1_START.docx` (this document) and `BOARD_KIT_2_FILES.docx`. Check that there is no folder `board-kit` in the repository root. If a file is missing, or the folder exists: STOP.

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

Step 6. Check the result. The folder `board-kit/` must hold exactly these: `INSTRUCTIONS.md`, `NAMES.md`, `OPERATIONS.md`, `names.json`, `names.herd.json`, `render.mjs`, and the folder `templates/` with {{TEMPLATE_FOLDERS}} folders inside it, each holding `up.sql` and `down.sql`. If anything is missing or extra: STOP. Then delete `unpack.mjs`. Leave the two .docx files where they are; do not add them, `unpack.mjs` or anything else that is not part of the install to a commit unless the owner tells you to.

From here on, never edit any file in `board-kit/` except `names.json`.

## Part 2. Before you start the install

1. Read these three files completely, in this order, before you run anything else:
   1. `board-kit/INSTRUCTIONS.md`
   2. `board-kit/NAMES.md`
   3. `board-kit/OPERATIONS.md`
2. Ask the owner these three questions and wait for the answers. Write the answers at the top of the report.
   1. "Which database is the INT database for this task? Give me its Hasura database name and how I connect to it with the database user that Hasura uses."
   2. "Which client do I use to run SQL scripts, so that each statement is its own transaction?"
   3. "Which exact command applies one Hasura migration by version in this repository?"
3. Start with step 1 of `board-kit/INSTRUCTIONS.md`.

## Where things are

- The existing earlier Board migrations in this repository (the "first port") are not your model. Do not copy from them, do not edit them, do not delete them. You read them only as the instructions say, as a second source for names.
- Paths that begin with `docs/` (for example `docs/herd-mapping.md` and the report `docs/board-install-report.md`) are relative to the repository root.
- Commands that the instructions tell you to run "from this folder" are run inside `board-kit/`.

## You are done when

1. Every step of `board-kit/INSTRUCTIONS.md` has been run, or a STOP was reached and reported.
2. `docs/board-install-report.md` exists with all 15 sections that step 12 lists, each one filled in or marked "none" or "not run" with the reason. Write into its section "Files" that the kit was unpacked from BOARD_KIT_2_FILES.docx and copy the one output line of Part 1, step 5.
3. You told the owner, in one message: whether the install passed its checks, every question that is still open, and that the two jobs of section 1 of `board-kit/OPERATIONS.md` (queue drain and change-log cleanup) are not set up.

Do nothing after that unless the owner asks. Later operations (drain the queue, clean the change log, rebuild, remove everything, start again from zero) are described in `board-kit/OPERATIONS.md`, and each is done only on the owner's request.
