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
| **B. A live subscription** | first after subscribing, and again whenever its result changes | `searchEagleIds`: the commit "Add the searchEagleIds subscription" shows most files it touched. That commit also holds unrelated changes, and it lacks the metadata check of step B8, which came later. Follow the steps here, not the commit. |

Read first: `docs/04-api-service-shared-live-queries.md` sections 4, 5 and 7. Shape B cannot be done correctly without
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
   **For shape B it is also carried into the query shape, unchanged.** The three query shapes of 1.3 each
   have a `characterType` field, and it is part of what makes two queries equal: boards of different
   character types do not share a query. Do not drop it, as the resolver of `bankEagleIds` does: that one
   is not live and has no shared query.
3. **For shape B: which existing query shape the input becomes.** A live operation is cheapest when its input
   becomes a `BoardCountQuery`, a `BoardQuery` or an `EagleSelectionQuery`, because the normal form, the
   dependencies and the selection keys already exist for those. **STOP** if it fits none of them.
4. **For shape B: whether an existing statement already returns this result.** Read the `build...Statement`
   functions of `packages/service/src/board/sql/board-query.sql.ts`. **STOP** and ask if one of them returns
   what the new operation must return for the same query shape: writing the same statement, fetch and
   registry method a second time under another name is not wanted, and whether to reuse them or
   to drop the new operation is for the person who asked to decide.
5. **For a result that is a list: that it has no limit.** Say in the report that the list is unbounded. Do
   not add a limit yourself.
6. **The names the client uses** for the operation and its fields. If they differ from the request, report
   the mismatch; do not rename.

## Shape A: a query answered once

### A1. The API schema: `packages/service/src/api/graphql/schema.graphql`

Add the field to `type Query`, and an `input` type for its arguments when it has more than one. Add a one-line
description in quotes above the field when what it returns for a missing or empty input is not obvious.

### A2. The input: `packages/service/src/api/graphql/graphql-input.schemas.ts` and `graphql-input.types.ts`

**Does the input need a zod schema?** Only when it has a rule, a default or a conversion that the GraphQL
schema of step A1 cannot express. `bankEagleIds` has none: its input type is written in the types file from
the types of `@herd/models` (`EagleBankInput`), and its resolver does not parse it. Do the same,
and skip the `parseGraphQLInput` line in A4, when GraphQL already checks everything.

Otherwise add a zod schema and, in the types file, the type of what arrives, derived from it with
`z.input`, as `EagleCodeSearchInput` is. The types file holds no `z.output` type: what the code uses is the
type the schema's `transform` returns, a type of `@herd/models` where one fits (`eagleCodeSearchInputSchema`
returns a `BoardCountQuery`) or a new named type. Build the schema from the schemas of `@herd/models` where
one exists, as `eagleCodeSearchInputSchema` does with `characterTypeSchema`. Such an input goes through `parseGraphQLInput`;
an input that fails becomes a `BAD_USER_INPUT` error with the path of each problem.

### A3. The SQL: a `.queries.ts` file in the domain folder

The query lives with its domain (`eagles/lookup`, `eagles/entities`, `board/...`), not in `api`. It is one
function that takes its arguments and a transaction and returns rows, as `fetchEagleIdsBySelection` does.
Every value is bound as a parameter; never put a value into the SQL text. The row shape is a named type in
the neighbouring `.types.ts` file.

**Do not copy the row type of the example.** `fetchEagleIdsBySelection` writes its row shape in place
(`fetchRows<{ id: string }>`), and its folder `eagles/lookup` has no `.types.ts` file. The new query gets a
named row type, in a `<name>.types.ts` file next to it; create the file when the folder has none.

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
- The resolver holds no logic of its own: it parses (when the input has a zod schema), calls, and returns.
  The example does two more things, and a new resolver copies them only when they apply to it: it takes
  `characterType` out of the input before the call, because its SQL has no use for it, and it answers an
  empty list without a call when the selection names no ids (`hasSelectedIds`). **STOP** and ask if you
  think the new operation needs any other step in its resolver.
- **A new resolver class must be added to `providers` in `packages/service/src/app/eagles.module.ts`.**
  Without it its operations do not work. The check of the last step
  finds a class that the module file does not name; it does not tell an import apart from an entry in
  `providers`, so look at the list yourself.

### A5. Tests

| File | What to add |
|---|---|
| `packages/service/test/api/graphql/graphql-input.spec.ts` | Only if you wrote a zod schema in A2: what it accepts, refuses and turns the input into. If the schema takes `characterType`, also that a missing one is refused, as the `describe` of `eagleCodeSearchInputSchema` has. |
| `packages/service/test/api/graphql/resolvers/resolvers.spec.ts` | The resolver passes the input on and returns the result. |
| A new spec under `packages/service/test`, in the folder that mirrors the query's folder | The SQL text and its bindings. **There is none to copy:** the example has no unit spec (`test/eagles/lookup` is empty, and its statement builder is not exported). Export the function that builds the statement, as the `build...Statement` functions of `board/sql/board-query.sql.ts` are, and test it as `packages/service/test/board/sql/board-query.sql.spec.ts` tests those. |
| `packages/service/test/standalone-schema.integration.spec.ts` | A case that runs the query against the fixture, as `fetchEagleIdsBySelection` has. An integration test: run it only if asked. |

### A6. The documents

A new operation makes these lines wrong. Change them:

- `docs/01-architecture-overview.md` section 4: the table of operations. If the operation takes
  `characterType`: the sentence below the table that counts and names the operations that require it. If
  it reads `herd.preset` for a selection by preset: the sentence "The board operations and `bankEagleIds`
  also read `herd.preset`".
- `docs/04-api-service-shared-live-queries.md` 7.8, "The queries that are not live": a row for the
  operation. And 7.5: if the operation has no zod schema, the sentence that names the operations without
  one.
- `docs/08-change-impact-reference.md` section 5, the row on `characterType`, if the operation takes it:
  the row counts the operations and names those where it is required and used for nothing.
- `performance/README.md`: the sentence "Every operation of the API is used by a scenario, except the two
  plain lookups". A new operation that no scenario uses is a third.

Then go to "The reference client".

## Shape B: a live subscription

A live subscription is a new **kind of shared query**. Equal inputs share one query; the query fetches on the
first subscriber and again when a change can affect it.

### B1. The API schema: `packages/service/src/api/graphql/schema.graphql`

Add the field to `type Subscription`, with a description that says when it sends.

### B2. The input: as A2

The schema's output must be the query shape chosen in step 1.3, as `eagleCodeSearchInputSchema` turns its
input into a `BoardCountQuery`. If the operation takes an input type that already exists, with its schema
and types, use them and add nothing here.

**The ids the result depends on go into `selection`.** A change is matched to a query by its selection
keys, and they are made from the `selection` of the query and from nothing else (B6). This is why
`eagleCodeSearchInputSchema` puts its `eagleIds` into `selection.eagleIds`. Ids put into a filter or into
any other field compile, and the result is then never fetched again when one of those eagles changes, with
no error.

### B3. The kind: `packages/service/src/board/query/board-query.constants.ts`

Add the kind to `BOARD_QUERY_KIND`, at the end. The value is lower-case words with underscores; it becomes a
label of the metrics. The key is the same words in upper case. The compiler now requires the kind in `SharedQueryRegistry` (step B6).

Two help texts in `packages/service/src/common/metrics/metrics.ts` describe the kinds in words. Change both: the help of `eagles_bff_subscription_updates_sent_total` lists the kinds by name
(add the new one), and
the help of `eagles_bff_shared_query_result_items` says what an item is for each kind, when the new kind
has `countResultItems` (B6).

### B4. The SQL: `packages/service/src/board/sql/board-query.sql.ts`

Add a `build...Statement` function, as `buildEagleSearchStatement`. It must take the expanded preset
selection as the other statements do, so a selection by preset works.

- **Name the table `eagle_row` and write every column as `eagle_row.<column>`,** with the column taken
  from `EAGLE_BOARD_ROW_COLUMN`. The check of B8 finds the columns a statement reads by this exact text. A
  column written with no alias, or under another alias, is not seen: the check then passes having compared
  nothing for it.
- **A result that is a list has a fixed order:** an `ORDER BY` that ends in a column that is unique, as
  `buildEagleSearchStatement` orders by the eagle id. A result is sent only when it differs from the last
  one sent, and the same rows in another order differ. Without a fixed order the clients get updates in
  which nothing changed.

### B5. The fetch: `packages/service/src/board/query/board-query-fetcher.ts`

Add a `fetch...` method that calls `fetchWithExpandedPresets` with the new kind, as `fetchEagleSearchResult`
does. The preset expansion and the query run in one transaction; do not split them.

### B6. The registry: `packages/service/src/board/shared-queries/shared-query-registry.ts`

Three additions:

1. A map for the kind in `queriesByKind`.
2. The kind in `getQueryAndListenerCounts`.
3. A `subscribeTo...` method with a `SharedQueryDefinition`. Its decisions are the design of the
   operation (`countResultItems` is optional; leave it out when the result is not a list):

   | Field | What it decides | Getting it wrong |
   |---|---|---|
   | `normalizedQuery` | Which inputs count as the same query | Equal queries are fetched separately, or different ones share a result |
   | `queryDependencies` | Which flat-row columns the result reads | **The result goes stale with no error**, or it is fetched on every change |
   | `getDependencyKeys` | Which selection keys the query listens to | A change to an eagle of the selection is not noticed |
   | `countResultItems` | The size reported to the metrics | Only the metric is wrong |

   `queryDependencies` must name **every** column the SQL of B4 reads. **STOP** if no existing
   `get...QueryDependencies` function describes the new query: a new one belongs in
   `board/query-dependencies` and needs a review of its own.

   **Normalize the query first, and use only the normalized one.** The first line of the method is
   `normalizeBoardQuery`, `normalizeBoardCountQuery` or `normalizeEagleSelectionQuery` of `@herd/utils`, for
   the query shape of step 1.3, as every existing `subscribeTo...` method has. The normalized query is what
   goes into `normalizedQuery`, into the dependencies function and into the fetch. The key that makes two
   queries one is a hash of the whole `normalizedQuery`: with the query as it arrived everything compiles,
   and equal queries that differ in the order of a list stop sharing.

   **`getDependencyKeys` is given only `normalizedQuery.selection`** (and the expanded presets after a
   fetch). Use `getEagleSelectionDependencyKeys`, as the board, count and search kinds do. Nothing outside
   `selection` can make a selection key: see B2.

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

The name in `@Args('...')` must be the argument's name in `schema.graphql` (`input` above; `query` for the
board operations). A wrong name gives the resolver an undefined input.

Put the method in the existing resolver class of its area (`BoardResolver` for an operation on a board
query). A new resolver class is for a new area, and goes into `providers` of `eagles.module.ts`, as in A4.

### B8. The metadata check: `tools/sql/verify-board-query-metadata.mjs`

Add the new statement to the shapes it checks, as `buildCountStatement` is checked against
`getCountQueryDependencies`, so that the columns its SQL reads are compared with the dependencies declared in
B6. `buildEagleSearchStatement` is checked the same way; copy that. **STOP** if you cannot add the new statement; do not skip this step silently.

The check's printed line does not change when a statement is added, and nothing fails if this step is
skipped. Name this step in the report, with the lines you added.

### B9. Tests

| File | What to add |
|---|---|
| `packages/service/test/api/graphql/graphql-input.spec.ts` | The input schema, only if you wrote a new one in B2. |
| `packages/service/test/api/graphql/resolvers/resolvers.spec.ts` | The resolver subscribes with the parsed input and streams the results. The registry mock of this file (`createSharedQueryRegistry`) needs the new method. |
| `packages/service/test/board/sql/board-query.sql.spec.ts` | The statement's text and bindings. |
| `packages/service/test/board/query/board-query-fetcher.spec.ts` | The fetch returns the result and the expanded presets. |
| `packages/service/test/board/shared-queries/shared-query-registry.spec.ts` | Equal inputs share one query; a change to a declared column fetches again; a change to another column does not. The fetcher mock of this file needs the new `fetch...` method. For a new kind, also add it to the expected counts of the existing test that compares `getQueryAndListenerCounts()` with an exact object. |
| `packages/service/test/api/graphql/graphql-websocket.integration.spec.ts` | A case that subscribes to the operation on a running service, as `searchEagleIds` has. An integration test: run it only if asked. |

### B10. The documents

A new operation or kind makes these lines wrong. Change them:

- `docs/01-architecture-overview.md`: the table of operations in section 4, and, if the operation takes
  `characterType`, the sentence below it that names the operations that require it.
- `docs/01-architecture-overview.md` section 4: the sentence "The board operations and `bankEagleIds` also
  read `herd.preset`", if it does not already cover the new operation.
- `docs/04-api-service-shared-live-queries.md`: the kinds of shared query in section 5.1; the opening
  lines of the document and 7.6, which both name "the board, count, filter-options and search"
  subscriptions or resolvers; and the row of `src/board/query` in section 8.
- `docs/07-monitoring-and-repair.md`: the list of kinds under the metrics table.
- `docs/08-change-impact-reference.md`: in section 6 the row of the `kind` label values; in section 5 the
  row on `characterType`, if the operation takes it, and the row "A statement reads a flat-row column that
  its dependencies do not declare", which names the statements the check of B8 covers.
- `performance/README.md`: the sentence "Every operation of the API is used by a scenario, except the two
  plain lookups", when no scenario uses the new operation.

## The reference client

For both shapes. `packages/client` is kept correct against the API, so the operation is added to its
transport in the same change.

1. In `packages/client/src/transport/herd-api.ts`, add the operation's text as a constant and one method
   that sends it. Copy from that file only:

   | Shape | Constant to copy | What to copy for the method |
   |---|---|---|
   | A, a query answered once | `EAGLES_QUERY` | Only the one call that sends: `this.socket.execute(...)` in `runEagleEntitiesRequest`. |
   | B, a live subscription | `BOARD_COUNT_SUBSCRIPTION` | `boardCount`, whole. |

   **For shape A, do not copy `fetchEagles`.** It and the methods under it share fetches that are already
   running, queue requests and convert entities to views. That is for the eagle details only. The new
   method sends the document with its variables and returns the result.

   The service's two examples, `bankEagleIds` and `searchEagleIds`, are not in the client: do not look for
   them there.

   **The types of the method.** The service's input types (`graphql-input.types.ts`) cannot be imported by
   the client. The input and the result are named types: one of `@herd/models` when it fits, as `boardCount`
   takes a `BoardCountQueryInput` and returns a `BoardCountEvent`; otherwise a new one in
   `packages/client/src/transport/herd-api.types.ts`. **STOP** and ask before adding a type to
   `packages/models` for the client alone.
2. In `packages/client/test/transport/herd-api.character-type.spec.ts`, add the new constant to the list of
   the test `sends only documents that are valid against the service schema`. If the operation takes
   `characterType`, add a document for it to the three other tests of that file as well: accepted with each
   value, required, and refused with a wrong value. The second `describe` of that file checks what `HerdApi`
   really sends: add the new method to the test that fits it, so that the character type it sends is
   checked.

State, effects and `packages/web` are a separate request. Say in the report that the real client must call
the new operation.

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

For shape B, the integration test of B9 proves that a running service sends the operation's result.

If a command fails, fix the cause. Do not weaken a check. If you cannot make it pass, STOP and report the
output.

## Report

- The operation, its shape (A or B), its input and its output.
- For shape B: the query shape it becomes, the dependencies function used, and the columns its SQL reads.
- Each file changed, one line each.
- The output of each command.
- Anything you were unsure about, and any mismatch with the request. Nothing silent.

## What this skill does not cover

- **The client beyond its transport:** its state, its effects and `packages/web`.
- **The performance suite** (`performance/k6/lib`) holds its own copies of the operations
  and does not exercise a new one until someone adds it there; say that too.
- **Limits.** The service has no limit on the number of subscriptions or on the size of an id list. Do not add
  one for the new operation alone.
- **Removing or renaming an operation.** A client may still call it. **STOP** and ask.

## Code rules

The rules broken most often:

- No inline types: an object shape or a union of literals gets a named type in the neighbouring `.types.ts`
  file.
- Names say what a thing is. Methods that read are `fetch...`; methods that open a live query are
  `subscribeTo...`. Booleans are `isX` or `hasX`.
- No guard, error code or fallback for a case that cannot happen.
- A `GraphQLError` is thrown only inside `api`.
- No comments in TypeScript sources.
- Prettier: single quotes, trailing commas, width 110. Keep each file's line endings as they are: format only
  the files you changed, with `npx prettier --write --end-of-line auto <files>`. Do not run `npm run format`.
