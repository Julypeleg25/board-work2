---
name: add-board-filter
description: Add a new filter to the Board (a new field of the board query's `filters`), in every place a filter must be listed, with tests. Use when asked to add, expose or support a new board filter. Not for a new group or sort option, and not for a new column of the flat row.
---

# Add a board filter

A board filter is one field of `filters` in a board query. It narrows the eagles of a board by a column of
`board.eagle_row`. A filter must be listed in seven places. The compiler forces two of them. The check script
at the end finds the others.

Background, if you need it: `docs/04-board-api-service.md` sections 4.2 and 7.5, and `docs/05-packages.md`
section 3.1.

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Do not skip a step** because it looks unnecessary. Report every step you did and every one you could not
  do.
- **Change only what this filter needs.** No clean-ups, no renames, no reordering of what is there.
- Follow the code rules in "Code rules" at the end.

## Step 0. Know these five things before editing

**Where a new entry goes:** in every list of this skill, add the filter **at the end**, after the last
existing one. Do not place it beside filters of its kind: in the SQL the order of the blocks is the order of
the placeholders, and moving it changes existing statements.

1. **The filter's name** in the API (camelCase, as the client sends it).
2. **The flat-row column it reads.** It must already be a key of `EAGLE_BOARD_ROW_COLUMN` in
   `packages/service/src/eagle-board-row/eagle-board-row.constants.ts`.
   **STOP** if the column does not exist there. Adding a column is a different operation, done first.
3. **What the client sends, and what each value means.** One of the shapes in the table of step 1.
   **STOP** if the request does not say what an empty list, `false`, or `null` means for this filter.
4. **Whether it activates the time-critical filter.** `isTimeCritical` takes effect only next to certain other
   filters (`isTimeCriticalFilterActive`). That list copies the original service: a filter belongs in it only
   if the original service has it behind the same gate. **STOP** and ask which it is; do not decide this
   yourself, and do not add a filter to the list because it looks similar to the ones there.
5. **The name the real client sends**, if this repository is not the one the real client is built against.
   Report a mismatch; do not rename anything to make it fit.

## Step 1. The schema: `packages/models/src/board-filters/board-filters.schemas.ts`

Add one field to `boardFiltersSchema`. Copy the shape of an existing filter of the same kind. No filter
accepts `null` as its whole value: a client leaves a filter out, and a `null` is refused for every filter.

| Kind | Client sends | Schema | Copy from |
|---|---|---|---|
| Any of several values | a list | `z.array(z.string()).optional()` (or `z.number().int()`) | `fang`, `reserveRank`, `remark` |
| Any of several values, where "no value" is also a choice | a list that may hold `null` | `z.array(z.string().nullable()).optional()` | `approvalA` |
| Yes or no, both meaningful, sent as a list | a list of booleans | `singleBooleanOptionSchema`: `[true]` or `[false]` becomes that value; both values, or an empty list, become no filter | `hasPartner`, `isAlternativeOptions`, `isGrazingOptions` |
| Yes or no, both meaningful, sent as one value | a boolean | `z.boolean().optional()` | `policy` |
| Only "yes" filters | a boolean | `z.boolean().optional()` | `onlyExistingSites` |
| Contains any of several texts | a list of texts | `searchTextListSchema` | `mooseCodes` |

The type `BoardFilters` is derived from the schema. Do not write a type for the field.

## Step 2. The normal form: `packages/utils/src/board-filters/board-filters.utils.ts`

Add the field to the object `normalizeBoardFilters` returns. The compiler requires it (`satisfies`).

| Kind | Line to add |
|---|---|
| A list | `name: toSortedUniqueList(filters.name),` |
| A boolean, both meaningful | `name: filters.name,` |
| A boolean where only "yes" filters | `name: filters.name \|\| undefined,` |
| A text | `name: filters.name,` |
| A list of texts | as `mooseCodes` has |

If the answer to step 0.4 was yes, add the field to `isTimeCriticalFilterActive` in the same file, in the
form the other fields of its kind use.

## Step 3. The columns it depends on: `packages/service/src/board/query-dependencies/query-dependencies.constants.ts`

Add the field to `FILTER_FIELDS` with the column or columns its SQL condition reads. The compiler requires the
key. The value must be **every** column the condition of step 4 reads: a query fetches again only when one of
these columns changes.

A boolean where only "yes" filters needs nothing more here. Its `false` already became `undefined` in step 2,
as `onlyExistingSites` shows, and a filter that is `undefined` adds no columns.

## Step 4. The SQL condition: `packages/service/src/board/sql/board-filters.sql.ts`

**The compiler does not force this step.** A filter without a condition compiles and filters nothing. The
check of step 8 finds it.

| Kind | Where |
|---|---|
| Any of several values, plain column | one row in `VALUE_FILTER_COLUMNS`: `['name', EAGLE_BOARD_ROW_COLUMN.X, 'text']` (`'int'`, `'boolean'`) |
| Any of several values with "no value" | one row in `NULLABLE_FILTER_COLUMNS` |
| Any of several ids against an id-array column | an `if` block like `wolfFilter` (`&&` against a bound `text[]`) |
| A boolean, a text, or anything else | a new `if` block at the end of `buildFilterConditions`, before its `return`, copied from the block of the filter you copied in step 1 |

Every value goes through `parameters.bind(...)`. Never put a value into the SQL text. A text match uses
`toContainsPattern`, so `%` and `_` stay ordinary characters. The existing text filters match with `LIKE`:
upper and lower case differ, and an eagle with no value in the column is left out. Say both in the report,
so the person who asked can object.

## Step 5. The API schema: `packages/service/src/api/graphql/schema.graphql`

Add the field to `input FiltersInput`, with the GraphQL type that matches step 1 (`[String!]`, `[String]` when
`null` is allowed inside, `[ID!]` for a list of ids, `Boolean`, `[Boolean!]`, `[Boolean]` for the list form of a yes-or-no filter, `String`, `[Int!]`, or a list of
an enum such as `[BlockedState!]`). Copy the type of the existing filter you copied in step 1. Add a one-line description in quotes above it only
when the meaning of its values is not obvious, as `latestEventAt` has. A filter of a kind that already exists
gets a description only if the filter you copied has one.

## Step 6. The metadata check: `tools/sql/verify-board-query-metadata.mjs`

Add a case for the filter to `filterCases`, one for each form of its condition (for a nullable list: one with
`null`; for a yes-or-no filter: one case for each value, in the form the client sends, such as `[true]` and `[false]`). This check proves that the SQL of step 4 reads
only the columns declared in step 3.

## Step 7. Tests

| File | What to add |
|---|---|
| `packages/models/test/board-filters/board-filters.schemas.spec.ts` | Only if you wrote a new transform or rule in step 1. A shared schema you reused (`searchTextListSchema`, `singleBooleanOptionSchema`) is already tested: add nothing. |
| `packages/utils/test/board-filters/board-filters.utils.spec.ts` | The filter in the test that fits its kind (sorted lists, kept booleans). If it activates the time-critical filter: in the list `activatingFilters` only. If it does not: in the list `otherFilters`. |
| `packages/service/test/board/sql/board-filters.sql.spec.ts` | A test of its condition and bindings, in a new `it`. Do not add to an existing `it` whose name lists its filters: that would need a rename. **And** the filter in the test `produces exactly one binding per placeholder when every filter is set`, and the number in its `toHaveLength(...)` raised by one. |
| `packages/service/test/standalone-schema.integration.spec.ts` | A case for the filter in the list that runs every filter against a real database. Its data is in `db/seed/herd-fixture.sql`; read it to know which eagles the case must return. An integration test: add the case, say in the report that it was not run, and run it only if asked. |
| `packages/service/test/board/query-dependencies/query-dependencies.utils.spec.ts` | Nothing for a filter. Its columns come from `FILTER_FIELDS`, which the compiler checks. |

Write test names as the existing ones: a sentence that says what the code does.

## Step 8. Prove it is complete

Run these from the repository root, in this order. Each must pass before the next.

1. `node .opencode/skills/add-board-filter/scripts/check-board-filters.mjs`
   Reads the source and lists every place where a filter is missing. It must print that all filters are listed
   in every place.
2. `npm run typecheck`
   Compiles every package and runs the metadata check of step 6.
3. `npx vitest run`
   The unit tests. Do not run the integration tests unless asked.

If a command fails, fix the cause. Do not weaken a test or a check to make it pass. If you cannot make it pass,
STOP and report the output.

## Step 9. Report

Report, in this form:

- The filter's name, its column, its kind, and whether it activates the time-critical filter.
- Each file changed, one line each.
- The output of the three commands of step 8.
- Anything you were unsure about, and anything in the request that did not match the code. Nothing silent.

## What this skill does not cover

- **The client.** `packages/client` and `packages/web` are stand-ins. Do not add the filter there unless
  asked. The real client must send the new field; say so in the report.
- **A new column of the flat row.** A different operation.
- **A new filter option list** (what the filter panel offers). That is `boardFilterOptions`, a different
  query.

## Code rules

The full rules, with examples, are in `docs/06-conventions.md`. Read it before writing code. The ones broken
most often:

- No inline types: an object shape or a union of literals gets a named type in the neighbouring `.types.ts`
  file.
- Names are clear, simple and specific. Booleans are `isX` or `hasX`.
- No guard, error code or fallback for a case that cannot happen.
- No comments in TypeScript sources.
- Prettier: single quotes, trailing commas, width 110. Keep each file's line endings as they are: format only
  the files you changed, with `npx prettier --write --end-of-line auto <files>`. Do not run `npm run format`.
