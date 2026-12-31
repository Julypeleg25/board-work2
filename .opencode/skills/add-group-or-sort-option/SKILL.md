---
name: add-group-or-sort-option
description: Add a new way to group or to sort a Board (a new value of `GroupOption` or `SortOption`), in every place it must be listed, with tests. Use when asked to let a board be grouped or sorted by another column. Not for a new filter, and not for a new column of the flat row.
---

# Add a group option or a sort option

A board query carries `groupBy`, a list of group options, and `sort`, one sort option with a direction. Each
option is a name that stands for one or more columns of `board.eagle_row`.

An option is listed in three places for a sort and three or four for a group. The compiler forces one of them.
The check script at the end finds the one that nothing else checks.

Background, if you need it: `docs/04-board-api-service.md` section 4.2, and `docs/05-packages.md` section 2.4.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Do not skip a step.** Report every step you did and every one you could not do.
- **Change only what this option needs.**
- Follow the code rules at the end.

## Step 0. Know these things before editing

1. **Group or sort.** They are separate lists. An option in both is two additions.
2. **The option's name** as the client sends it: capitals with underscores, as the existing ones.
3. **The flat-row column it reads.** It must already be a key of `EAGLE_BOARD_ROW_COLUMN` in
   `packages/service/src/eagle-board-row/eagle-board-row.constants.ts`.
   **STOP** if it is not there. Adding a column is the skill `add-flat-row-column`, done first.
4. **For a group option, the kind of column:**

   | Kind | Example | Covered here |
   |---|---|---|
   | One value for each eagle (text) | `CLAN`, `FANG` | Yes |
   | One value that is not text (a number, a boolean) | `GROVE_RANK_FILTER` | Yes |
   | A list of names for each eagle, shown as one title | `HORNET`, `ELEPHANT_IDS` | Yes |
   | A group whose titles depend on which entities the board selected | `WOLF`, `HAWK`, `BOAR` | **STOP** |

   The last kind reads a second column, a label query and the selection. It is a design task, not a recipe.
5. **For a group option, what an eagle without a value belongs to.** Today every such eagle falls into the
   group with no title. **STOP** if the request wants anything else.
6. **The name the real client sends**, if this repository is not the one the real client is built against.
   Report a mismatch; do not rename.

## Step 1. The models: `packages/models/src/board/board-query.constants.ts`

Add the value to `GroupOption` or `SortOption`. Key and value are the same text:

```ts
NEW_OPTION: 'NEW_OPTION',
```

The input schema (`boardQuerySchema`) and the types follow from this object. Do not change them.

## Step 2. The columns it depends on: `packages/service/src/board/query-dependencies/query-dependencies.constants.ts`

The compiler now requires the option here.

- **Sort:** add it to `SORT_FIELDS` with its one column.
- **Group:** add it to `GROUP_FIELDS` with a list of the column or columns its group key reads.

A query fetches again only when one of these columns changes. A column that is read and not listed makes the
board go stale without any error.

## Step 3. The SQL

- **Sort: nothing to write.** `buildEagleSortSql` in `packages/service/src/board/sql/board-grouping.sql.ts`
  reads `SORT_FIELDS`. Every option but `EAGLE_ID` sorts with missing values last and the eagle id as the
  tie-breaker.
- **Group, one text value for each eagle: nothing to write.** The `default` branch of `buildGroupKeySql`, in
  the same file, uses the first column of `GROUP_FIELDS`.
- **Group, a value that is not text:** add a `case` that casts it, as `GROVE_RANK_FILTER` has (`::text`).
  Every group key is text. **No command of step 6 finds a missing cast:** the statement is built and never
  run. Look up the column's type in
  `packages/board-db/sql/migrations/1796256000001_board_tables/up.sql` (or the migration that added it); do not judge it
  from the name.
- **Group, a list of names:** add a `case` that returns `buildGroupNameSql(...)` of the names column, as
  `HORNET` has.

## Step 4. The API schema: `packages/service/src/api/graphql/schema.graphql`

Add the value to `enum GroupOption` or `enum SortOption`.

**The compiler does not force this step.** Without it everything compiles and the unit tests pass, and the
API refuses every request that uses the new option. The check of step 6 finds it.

## Step 5. Tests

| File | What to add |
|---|---|
| `packages/service/test/board/sql/board-query.sql.spec.ts` | Only if you added a `case` in step 3: the new option in the `it` that covers its kind. |
| `packages/service/test/board/query-dependencies/query-dependencies.utils.spec.ts` | Only if the option reads more than one column. |

An option that needed no SQL needs no new test: the metadata check of step 6 builds a query for every group
option and every sort option, and fails if its SQL reads a column that step 2 did not declare.

## Step 6. Prove it is complete

Run from the repository root, in this order. Each must pass before the next.

1. `node .opencode/skills/add-group-or-sort-option/scripts/check-api-enums.mjs`
   Compares every enum of `schema.graphql` with the constant object of the same name in the models. This is
   the one check of step 4.
2. `npm run typecheck`
   Compiles every package, which checks step 2, and runs the metadata check.
3. `npx vitest run`
   The unit tests. Do not run the integration tests unless asked.

If a command fails, fix the cause. Do not weaken a check. If you cannot make it pass, STOP and report the
output.

## Step 7. Report

- The option, group or sort, its column or columns, and for a group its kind.
- Each file changed, one line each.
- The output of the three commands of step 6.
- **For a sort option, this line as it is:** "No index was added. A sort on this column orders the matching
  rows in memory. Whether that is fast enough at production size was not measured."
- Anything you were unsure about. Nothing silent.

## What this skill does not cover

- **An index for a new sort.** An index is a migration: the skill `change-board-sql`, and only when asked.
- **The client.** `packages/client` and `packages/web` are stand-ins. The real client must send the new
  value; say so in the report. One place there must change with you, or `npm run build` fails:
  `packages/web/src/app/query-options.ts` holds a label for every group option and every sort option
  (`GROUP_OPTION_LABELS`, `SORT_OPTION_LABELS`). Add the label. `npm run typecheck` does not build that
  package, so it does not show this.
- **Changing or removing an option.** A client may hold the old value in a saved view. **STOP** and ask.

## Code rules

The full rules, with examples, are in `docs/06-conventions.md`. Read it before writing code. The ones broken
most often:

- No inline types: an object shape or a union of literals gets a named type in the neighbouring `.types.ts`
  file.
- Names are clear, simple and specific.
- No guard, error code or fallback for a case that cannot happen.
- No comments in TypeScript sources.
- Prettier: single quotes, trailing commas, width 110. Keep each file's line endings as they are: format only
  the files you changed, with `npx prettier --write --end-of-line auto <files>`. Do not run `npm run format`.
