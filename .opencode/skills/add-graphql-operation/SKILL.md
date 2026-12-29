---
name: add-graphql-operation
description: Add a new operation to the Board API service's GraphQL API. Either a query that is answered once, or a live subscription that sends its result again whenever it changes (a new kind of shared query). Use when asked to add an endpoint, query or subscription to the API service. Not for a new filter, group or sort option of an existing operation.
---

# Add a GraphQL operation

The API service is read-only and schema-first: `schema.graphql` is written by hand, and resolver classes are
bound to it by name. There are two shapes of operation this skill covers:

| Shape | Answers | Example to copy |
|---|---|---|
| **A. A query answered once** | when asked | `bankEagleIds` in `eagle-lookup.resolver.ts` |
| **B. A live subscription** | on subscribe, and again whenever its result changes | `searchEagleIds`: commit "Add the searchEagleIds subscription" shows every file it touched |

Read first: `docs/04-board-api-service.md` sections 4, 5 and 7. Shape B cannot be done correctly without
section 4 (how a change is matched to a query).

## Rules for this skill

- **Do not guess.** If something below is not known from the request or the code, STOP and ask the person who
  asked. The stop points are marked **STOP**.
- **Do not skip a step.** Report every step you did and every one you could not do.
- **Change only what this operation needs.**
- Follow the code rules at the end.

## Step 0. Stop here if the operation is one of these

- **It writes data.** The service is connected to a read replica and reads only. **STOP.**
- **It is a live subscription whose result reads something other than `board.eagle_row`** (a source table, or
  data of another service). A change is matched to a query by flat-row columns and by selection keys. A
  result that depends on anything else is never fetched again, with no error. **STOP**: this is a design
  task.
- **It is a stream that is not "the result of one query, sent again when it changes"**, such as the entity
  version stream. **STOP.**
- **It needs to know who the user is.** Authentication is not part of this repository. **STOP.**

## Step 1. Know these things before editing

1. **The operation's name and its exact input and output**, as the client will send and read them.
   **STOP** if the request gives a description and not the shape.
2. **Whether `characterType` is part of the input.** **STOP** and ask. Do not add it because the other
   operations have it, and do not leave it out because nothing reads it. If it is part of the input, it is
   required, it has no default, and nothing may be derived from it.
3. **For shape B: which existing query shape the input becomes.** A live operation is cheapest when its input
   becomes a `BoardCountQuery`, a `BoardQuery` or an `EagleSelectionQuery`, because the normal form, the
   dependencies and the selection keys already exist for those. **STOP** if it fits none of them.
4. **The names in the actual repo**, if this repository uses stand-in names. Report a mismatch; do not rename.

## Shape A: a query answered once

### A1. The API schema: `packages/service/src/api/graphql/schema.graphql`

Add the field to `type Query`, and an `input` type for its arguments when it has more than one. Add a one-line
description in quotes above the field when what it returns for a missing or empty input is not obvious.

### A2. The input: `packages/service/src/api/graphql/graphql-input.schemas.ts` and `graphql-input.types.ts`

Add a zod schema for the input and, in the types file, the two types derived from it: what arrives
(`z.input`) and what the code uses (`z.output`). Build it from the schemas of `@herd/models` where one exists,
as `eagleBankInputSchema` does. Every input goes through `parseGraphQLInput`; an input that fails becomes a
`BAD_USER_INPUT` error with the path of each problem.

### A3. The SQL: a `.queries.ts` file in the domain folder

The query lives with its domain (`eagles/lookup`, `eagles/entities`, `board/...`), not in `api`. It is one
function that takes its arguments and a transaction and returns rows, as `fetchEagleIdsBySelection` does.
Every value is bound as a parameter; never put a value into the SQL text. The row shape is a named type in
the neighbouring `.types.ts` file.

### A4. The resolver: `packages/service/src/api/graphql/resolvers`

Add a method to the resolver class of the same domain, or a new class in a new `<domain>.resolver.ts` file:

```ts
@Query('operationName')
async fetchSomething(@Args('input') queryInput: SomethingInput): Promise<Result> {
  const query = parseGraphQLInput(somethingInputSchema, queryInput);

  return this.databaseQueryFetcher.fetchQueryResult('something', (transaction) =>
    fetchSomething(query, transaction),
  );
}
```

- The first argument of `fetchQueryResult` is the name the fetch duration is measured under. Use
  lower-case words with underscores.
- The resolver holds no logic: it parses, calls, and returns.
- **A new resolver class must be added to `providers` in `packages/service/src/app/eagles.module.ts`.**
  No compiler or unit test fails if it is not, and its operations do not work. The check of the last step
  finds a class that the module file does not name; it does not tell an import apart from an entry in
  `providers`, so look at the list yourself.

### A5. Tests

| File | What to add |
|---|---|
| `packages/service/test/api/graphql/graphql-input.spec.ts` | What the input schema accepts, refuses and turns the input into. |
| `packages/service/test/api/graphql/resolvers/resolvers.spec.ts` | The resolver passes the parsed input on and returns the result. |
| A spec next to the query's folder under `packages/service/test` | The SQL text and its bindings. |

Then go to "Prove it is complete".

## Shape B: a live subscription

A live subscription is a new **kind of shared query**. Equal inputs share one query; the query fetches on the
first subscriber and again when a change can affect it.

### B1. The API schema: `packages/service/src/api/graphql/schema.graphql`

Add the field to `type Subscription`, with a description that says when it sends.

### B2. The input: as A2

The schema's output must be the query shape chosen in step 1.3, as `eagleCodeSearchInputSchema` turns its
input into a `BoardCountQuery`.

### B3. The kind: `packages/service/src/board/query/board-query.constants.ts`

Add the kind to `BOARD_QUERY_KIND`. The value is lower-case words with underscores; it becomes a label of the
metrics. The compiler now requires the kind in `SharedQueryRegistry` (step B6).

### B4. The SQL: `packages/service/src/board/sql/board-query.sql.ts`

Add a `build...Statement` function, as `buildEagleSearchStatement`. It must take the expanded preset
selection as the other statements do, so a selection by preset works.

### B5. The fetch: `packages/service/src/board/query/board-query-fetcher.ts`

Add a `fetch...` method that calls `fetchWithExpandedPresets` with the new kind, as `fetchEagleSearchResult`
does. The preset expansion and the query run in one transaction; do not split them.

### B6. The registry: `packages/service/src/board/shared-queries/shared-query-registry.ts`

Three additions:

1. A map for the kind in `queriesByKind`.
2. The kind in `getQueryAndListenerCounts`.
3. A `subscribeTo...` method with a `SharedQueryDefinition`. Its four decisions are the design of the
   operation:

   | Field | What it decides | Getting it wrong |
   |---|---|---|
   | `normalizedQuery` | Which inputs count as the same query | Equal queries are fetched separately, or different ones share a result |
   | `queryDependencies` | Which flat-row columns the result reads | **The result goes stale with no error**, or it is fetched on every change |
   | `getDependencyKeys` | Which selection keys the query listens to | A change to an eagle of the selection is not noticed |
   | `countResultItems` | The size reported to the metrics | Only the metric is wrong |

   `queryDependencies` must name **every** column the SQL of B4 reads. **STOP** if no existing
   `get...QueryDependencies` function describes the new query: a new one belongs in
   `board/query-dependencies` and needs the owner's review.

### B7. The resolver

```ts
@Subscription('operationName', { resolve: (result: Result) => result })
subscribeToSomething(@Args('input') input: SomethingInput): AsyncIterableIterator<Result> {
  const query = parseGraphQLInput(somethingInputSchema, input);

  return subscribeToQueryUpdates<Result>(BOARD_QUERY_KIND.SOMETHING, (listener) =>
    this.sharedQueryRegistry.subscribeToSomething(query, listener),
  );
}
```

A new resolver class goes into `providers` of `eagles.module.ts`, as in A4.

### B8. The metadata check: `tools/sql/verify-board-query-metadata.mjs`

Add the new statement to the shapes it checks, as `buildCountStatement` is checked against
`getCountQueryDependencies`, so that the columns its SQL reads are compared with the dependencies declared in
B6. `buildEagleSearchStatement` is checked the same way; copy that. **STOP** if you cannot add the new statement; do not skip this step silently.

### B9. Tests

| File | What to add |
|---|---|
| `packages/service/test/api/graphql/graphql-input.spec.ts` | The input schema. |
| `packages/service/test/api/graphql/resolvers/resolvers.spec.ts` | The resolver subscribes with the parsed input and streams the results. |
| `packages/service/test/board/sql/board-query.sql.spec.ts` | The statement's text and bindings. |
| `packages/service/test/board/query/board-query-fetcher.spec.ts` | The fetch returns the result and the expanded presets. |
| `packages/service/test/board/shared-queries/shared-query-registry.spec.ts` | Equal inputs share one query; a change to a declared column fetches again; a change to another column does not. For a new kind, also add it to the expected counts of the existing test that compares `getQueryAndListenerCounts()` with an exact object. |

## Prove it is complete

Run from the repository root, in this order. Each must pass before the next.

1. `node .opencode/skills/add-graphql-operation/scripts/check-graphql-operations.mjs`
   Every operation of `schema.graphql` has a resolver of the same kind and name, every resolver names an
   operation of the schema, and every resolver class is in the module.
2. `node .opencode/skills/add-group-or-sort-option/scripts/check-api-enums.mjs`
   Only if you added or changed an `enum` in `schema.graphql`.
3. `npm run typecheck`
4. `npx vitest run`
   The unit tests. Do not run the integration tests unless asked.

**What these do not prove.** No command here sends the operation to a running service. For shape B, no
command proves that the result is sent again after a change in a real database: only an integration test
does, and those run only when the person who asked agrees. If none was run, the report says so in its first
line.

If a command fails, fix the cause. Do not weaken a check. If you cannot make it pass, STOP and report the
output.

## Report

- The operation, its shape (A or B), its input and its output.
- For shape B: the query shape it becomes, the dependencies function used, and the columns its SQL reads.
- Each file changed, one line each.
- The output of each command, and what was not run.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## What this skill does not cover

- **The client.** `packages/client` and `packages/web` are stand-ins. The real client must call the new
  operation; say so in the report.
- **Limits.** The service has no limit on the number of subscriptions or on the size of an id list. Do not add
  one for the new operation alone.
- **Removing or renaming an operation.** A client may still call it. **STOP** and ask.

## Code rules

The full rules, with examples, are in `docs/06-conventions.md`. Read it before writing code. The ones broken
most often:

- No inline types: an object shape or a union of literals gets a named type in the neighbouring `.types.ts`
  file.
- Names say what a thing is. Methods that read are `fetch...`; methods that open a live query are
  `subscribeTo...`. Booleans are `isX` or `hasX`.
- No guard, error code or fallback for a case that cannot happen.
- A `GraphQLError` is thrown only inside `api`.
- No comments in TypeScript sources.
- Prettier: single quotes, trailing commas, width 110. Keep each file's line endings as they are.
