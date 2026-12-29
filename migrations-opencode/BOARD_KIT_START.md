# Board install: start here

This is the whole task description. Everything else you need is in the folder `board-kit/` in the root of this
repository.

## Your task

Install the Board database layer on the INT database of this repository, by following
`board-kit/INSTRUCTIONS.md` from its first line to its last, in order, without skipping anything.

All SQL is already written and reviewed. You do not write SQL and you do not edit SQL. Your work is: find the
actual names of the source tables and columns, write them into `board-kit/names.json`, run the tool, apply what it
writes, check it, and report.

## Before you start

1. Check that the folder `board-kit/` is in the repository root and holds exactly these: `INSTRUCTIONS.md`,
   `NAMES.md`, `OPERATIONS.md`, `names.json`, `names.herd.json`, `render.mjs`, and the folder `templates/` with
   16 folders inside it. If anything is missing or extra: stop and tell the owner.
2. Read these three files completely, in this order, before you run anything:
   1. `board-kit/INSTRUCTIONS.md`
   2. `board-kit/NAMES.md`
   3. `board-kit/OPERATIONS.md`
3. Ask the owner these three questions and wait for the answers. Write the answers at the top of the report.
   1. "Which database is the INT database for this task? Give me its Hasura database name and how I connect to
      it with the database user that Hasura uses."
   2. "Which client do I use to run SQL scripts, so that each statement is its own transaction?"
   3. "Which exact command applies one Hasura migration by version in this repository?"

## The rules, in short. The full rules are in `board-kit/INSTRUCTIONS.md` and they decide

1. Never write or edit SQL. The only file you edit is `board-kit/names.json`.
2. Never guess anything: not a name, not a meaning, not a JSON key, not a command, not a database. Use the actual names of this repository exactly as the database shows them, camelCase included.
3. Never change or leave out anything silently. Everything goes into the report, with the reason. Everything that has to be adapted, corrected or added is asked first, in full, and recorded in the adaptations register.
4. When the instructions say STOP: stop, write down what happened, ask the owner in the five parts that
   "How to ask" describes, and wait. Do not try another way.
5. Work only on the INT database the owner named. Never on production.
6. Touch nothing else in the repository: no application code, no other migrations, no Hasura metadata.
7. Anything the instructions do not describe, or that you find unclear, is a STOP.

## Where things are

- The existing earlier Board migrations in this repository (the "first port") are not your model. Do not copy from
  them, do not edit them, do not delete them. You read them only as the instructions say, as a second source for
  names.
- Paths that begin with `docs/` (for example `docs/herd-mapping.md` and the report
  `docs/board-install-report.md`) are relative to the repository root.
- Commands that the instructions tell you to run "from this folder" are run inside `board-kit/`.

## You are done when

1. Every step of `board-kit/INSTRUCTIONS.md` has been run, or a STOP was reached and reported.
2. `docs/board-install-report.md` exists with all 15 sections that step 12 lists, each one filled in or marked
   "none" or "not run" with the reason.
3. You told the owner, in one message: whether the install passed its checks, every question that is still open,
   and that the two jobs of section 1 of `board-kit/OPERATIONS.md` (queue drain and change-log cleanup) are not
   set up.

Do nothing after that unless the owner asks. Later operations (drain the queue, clean the change log, rebuild,
remove everything, start again from zero) are described in `board-kit/OPERATIONS.md`, and each is done only on
the owner's request.
