# Board analysis: start here

This document is the whole task description. It comes with one more document, BOARD_ANALYSIS_2_FILES.docx. Both are in the root of this repository.

BOARD_ANALYSIS_2_FILES.docx is not for reading. It holds every file of the Board analysis kit as text, each with a checksum. Part 1 of this document turns it into the folder `board-analysis-kit/` with a small tool. Do not copy files out of that document by hand, and do not retype anything from it.

## Your task

Answer a list of questions about this repository and its INT database, read-only, and write the answers into one file. First do Part 1 of this document. Then follow `board-analysis-kit/ANALYSIS.md` from its first line to its last, in order, without skipping anything.

You install nothing and you change nothing. All SQL is already written. You do not write SQL and you do not edit SQL.

## The rules, in short. The full rules are in `board-analysis-kit/ANALYSIS.md` and they decide

1. The names in this repository are correct: the tables, the columns, the existing Board migrations, the names file. Never rename or "fix" a name, and never edit the names file. Where this kit expects another name, report the difference in full and go on. If you believe a name must change, STOP, report it in full, and wait for the owner's answer.
2. Read only. In the database run only the queries the kit writes, each a single SELECT or SHOW, exactly as written.
3. Never guess. Every answer has its evidence. Where there is none, the answer is NOT FOUND or NEEDS OWNER.
4. The answer file holds herd names only. No real table, column, schema, role or business word, and no value from the data.
5. When the instructions say STOP: stop, ask the owner in the five parts that "How to ask" in `board-analysis-kit/ANALYSIS.md` describes, and wait. Do not try another way. Before the kit is unpacked, a STOP means: show the owner the exact command and its complete output, and wait.
6. Work only on the database the owner names. Never on production.
7. Touch nothing else in the repository: no application code, no migrations, no Hasura metadata, not the folder `board-kit/`.
8. Do not commit anything.
9. Anything the instructions do not describe, or that you find unclear, is a STOP.

## Part 1. Unpack the kit

Do these six steps in order, in the repository root.

Step 1. Check that these two files are in the repository root: `BOARD_ANALYSIS_1_START.docx` (this document) and `BOARD_ANALYSIS_2_FILES.docx`. Check that there is no folder `board-analysis-kit` and no file `unpack.mjs` in the repository root. If a file is missing, or the folder or `unpack.mjs` exists: STOP.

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
UNPACK FAILED: give exactly one argument: the path of BOARD_ANALYSIS_2_FILES.docx
Nothing was written. STOP and show this output to the owner.
```

These two lines are the expected result of this check only; here they do not mean STOP. Any other output (for example a syntax error) means the file is not an exact copy: delete `unpack.mjs`, do step 3 again once, and if the output is still different: STOP.

Step 5. Unpack. Run:

```
node unpack.mjs BOARD_ANALYSIS_2_FILES.docx
```

The output must be exactly this one line:

```
{{SUCCESS_LINE}}
```

Any other output: STOP. Do not repair anything, do not create a file of the kit yourself, do not edit `unpack.mjs` to make it pass. The tool writes nothing unless every file matches its checksum, so after a failure there is no `board-analysis-kit` folder.

If your tools cannot use the .docx file at all, ask the owner for the plain text of BOARD_ANALYSIS_2_FILES.docx saved as `BOARD_ANALYSIS_2_FILES.txt` (UTF-8), and run `node unpack.mjs BOARD_ANALYSIS_2_FILES.txt` instead. The expected output is the same.

Step 6. Check the result. The folder `board-analysis-kit/` must hold exactly these {{FILE_COUNT}} files: {{FILE_LIST}}. If anything is missing or extra: STOP. Then delete `unpack.mjs`. Leave the two .docx files where they are.

From here on, never edit any file in `board-analysis-kit/`, except where `ANALYSIS.md` tells you to (the folder `out/` that the tool writes, and `mask-allowed.json` on the owner's word).

## Part 2. The analysis

1. Read `board-analysis-kit/ANALYSIS.md` completely before you run anything else.
2. Start with Step 1 of `board-analysis-kit/ANALYSIS.md`: it is a STOP with questions for the owner.

## You are done when

1. Every step of `board-analysis-kit/ANALYSIS.md` has been done, or a STOP was reached and reported.
2. `docs/board-analysis-answers.md` exists with one section for every question, and the check of Step 7 printed `CHECK PASSED`.
3. You told the owner, in one message: the path of the answer file, the counts of ANSWERED, NOT FOUND and NEEDS OWNER, and every difference in names that you reported.

Do nothing after that unless the owner asks. Two questions (D8 and G3) ask for a second read at a later time: do them when the time has passed or when the owner tells you to.
