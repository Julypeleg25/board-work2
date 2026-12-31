# Query models and normalization: what the service and the client share

This document explains the design of the two packages that the service and the client both use,
`packages/models` and `packages/utils`.
Read `01-architecture-overview.md` first.

## 1. Why two shared packages exist

The client builds a query and the service runs it. Both must agree on three things:

- **What a query looks like**: its fields and their allowed values.
- **What a result looks like.**
- **When two queries are the same query.** The service shares one running query between clients that asked
  the same question. The client uses the same test to tell whether a board's query really changed.
  Both need the same answer to "the same".

The first two are `packages/models`. The third is `packages/utils`.

| Package | Name | Holds | Depends on |
|---|---|---|---|
| `packages/models` | `@herd/models` | Types, fixed values and validation schemas. No logic. | `zod` |
| `packages/utils` | `@herd/utils` | Pure functions over the models. No state, no input or output. | `@herd/models` |

`packages/service`, `packages/client` and `packages/web` each depend on both. The dependency goes one way:
`utils` imports `models`, and neither imports anything else of this repository.

**The rule for what goes where:** a shape or a list of allowed values goes into `models`. A function goes
into `utils`, and only if both the service and the client need the same answer from it. A function only the
service needs stays in the service.

## 2. `packages/models`

### 2.1 Folders

| Folder | Holds |
|---|---|
| `character-type` | The `CharacterType` values and their schema. |
| `eagle-selection` | `EagleSelection` (which eagles a query is about) and `EagleSelectionQuery` (a selection with its `characterType`). |
| `board-filters` | `BoardFilters`, `BlockedState`, `PolygonPoint`. |
| `board` | `BoardQuery`, `BoardCountQuery`, `BoardSort`, the group and sort options, and the result: `BoardResult`, `BoardGroup` and the two event shapes. |
| `board-filter-options` | `BoardFilterOptions`: what the filter panel can offer. |
| `eagles` | `EagleEntity`, `EaglePlanningNames`, and the shapes of the entity stream. |

Each folder uses up to three kinds of file: `.constants.ts` for fixed values, `.schemas.ts` for zod schemas,
`.types.ts` for types.

### 2.2 Inputs are schemas, results are plain types

**A query a client sends is defined as a zod schema, and its type is derived from the schema:**

```ts
export const eagleSelectionSchema = z.object({ ... });
export type EagleSelection = z.output<typeof eagleSelectionSchema>;
```

There is one definition. The check that runs on a request and the type the compiler uses cannot drift apart.
The service validates every board, count and filter-options request with these schemas. The search has a schema of
its own in the service, `eagleCodeSearchInputSchema`. The other operations (`bankEagleIds`, `eaglesByIds`,
`eaglePlanningNames` and the two of the entity stream) have no zod schema: GraphQL alone checks them
(`04-api-service-shared-live-queries.md`, section 7.5).

**A schema gives two types,** because it can change the value (2.3):

| Type | What it is |
|---|---|
| `BoardQuery`, `BoardCountQuery`, `BoardFilters` | The schema's output: what the code works with. |
| `BoardQueryInput`, `BoardCountQueryInput`, `BoardFiltersInput` | The schema's input: what a client sends. |

The service has its own `BoardQueryInput` and `BoardCountQueryInput` in `graphql-input.types.ts`. In those
`filters` and `sort` may be missing, because the API fills them in; in the types of `models` they are required.

**What the service sends back is a plain TypeScript interface**, such as `BoardResult` or `EagleEntity`. The
service builds these itself, so nothing validates them at run time.

### 2.3 A schema can change the value, not only check it

Some schemas convert what the client sent into the form the rest of the code works with. The type everyone
uses is the schema's **output**, so the code below the API never sees the raw form.

| Field | The client sends | The code gets |
|---|---|---|
| `latestEventAt` | `[]`, `['true']`, `['false']`, or two ISO times | nothing, `{ isPresent }`, or `{ from, to }` |
| `mooseCodes` | a list of texts | the list without its empty texts |
| `hasPartner`, `isAlternativeOptions`, `isGrazingOptions` | a list of booleans | `true` or `false` for `[true]` or `[false]`; nothing for both values or an empty list |

**`null` is refused.** `schema.graphql` allows `null` for every optional field, and zod does not: `fang: null` is
answered with `BAD_USER_INPUT`. A client must leave the field out. The API accepts `null` only for `filters` and
`sort`, and for `eagleIds` and `text` of the search. A `null` inside a list is a different thing: for the
approvals, `method`, `coordinationStatus` and `huntStatus` it means "no value".

The schemas check shape and allowed values only. They hold no rule on values the client produces itself:
a repeated `groupBy` option or a point outside the map is accepted.

### 2.4 Fixed values are objects, not TypeScript enums

`GroupOption`, `SortOption`, `SortDirection`, `BlockedState` and `CharacterType` are each a constant object
and a type of the same name:

```ts
export const SortDirection = { ASC: 'ASC', DESC: 'DESC' } as const;
export type SortDirection = (typeof SortDirection)[keyof typeof SortDirection];
```

Code writes `SortDirection.ASC`, and the value is the plain text `'ASC'`, the same text the GraphQL enum uses.
This is a convention of the repository: fixed values are constant objects, not TypeScript enums. A plain text
from a request is then already a valid value with no conversion, and `z.enum` takes the object directly.

The values must match the enums in the service's `schema.graphql`. `npm run typecheck` compares the two lists
(`check:api-lists`) and fails when a value is in one and not in the other.

### 2.5 The board result is flat

`BoardResult` does not nest groups inside groups. It holds:

- `groups`: every group by its id, each with its `parentId`, `depth`, `childIds` and `eagleIds`. Only the
  groups of the last grouping level hold eagles. A group's id is the path of group values that leads to it.
  The `parentId` of a top-level group is an empty text (`TOP_LEVEL_GROUP_PARENT_ID`). A group of eagles without a
  value has the `key` `null`.
- `rootGroupIds`: the top-level groups, in order.
- `eagleIds`: the eagles in order, for a board with no grouping. Empty when the board is grouped.
- `total` and `limitedCount`: how many eagles match, and how many the result holds after the result limit.

A group has two counts: `eagleCount`, the eagles of the group that are in this result, and `fullEagleCount`,
the eagles of the group before the result limit. A group whose eagles are all past the limit is not in the
result.

**An eagle is in one group only.** An eagle with the wolves A and B, on a board grouped by wolf, is in a group
with the key `A, B`, not in a group A and a group B. Hawks, hornets and elephants work the same way. When the
selection names wolves or hawks, only the names of those count.

**What depends on this shape.** The service builds it (`buildBoardTree`) and reads `limitedCount` for a metric.
Only the client reads the rest, so the shape can change, but only together with the client. GraphQL sends the
result as the scalar `JSON`, so neither it nor `schema.graphql` shows a mismatch between the two.

### 2.6 `BoardCountQuery` is a part of `BoardQuery`

`BoardCountQuery` is `BoardQuery` without `groupBy` and `sort`: grouping and order do not change a count. Two
boards that differ only in grouping or order share one count query.

## 3. `packages/utils`

### 3.1 Normal form: why it exists

Two clients can describe the same board in different ways: ids in a different order, an id twice, an empty
list where the other sent nothing. For the service these must be **one** shared query, or the same SQL runs
twice. So before a query gets its key it is brought to one normal form.

`normalizeBoardQuery`, `normalizeBoardCountQuery` and `normalizeEagleSelectionQuery` do this:

| Rule | Function | Example |
|---|---|---|
| A list is sorted and its duplicates are removed. | `toSortedUniqueList` | `[3, 1, 3]` becomes `[1, 3]` |
| An empty list becomes nothing. | `toSortedUniqueList` | `[]` becomes `undefined` |
| A value that filters nothing becomes nothing. | `normalizeBoardFilters` | `onlyExistingSites: false`, an empty `polygons` |
| `isTimeCritical` is kept only when it takes effect. | `isTimeCriticalFilterActive` | see 3.2 |

`groupBy` and `sort` are kept as they are: their order is part of the question.

Two values are also kept as they were sent, although they can mean the same: `polygons`, with their corners, and
the two texts of `latestEventAt`. The same shape begun at another corner, or the same moment written in another
time zone, is a different query. Both results are correct; the only cost is that the SQL runs twice.

The normal form is also what the service runs. `SharedQueryRegistry` normalizes first and passes the normal
form to the SQL builders, so the key and the SQL are always computed from the same value.

Both normalizers end with `satisfies Record<keyof ..., unknown>`. A new field in `BoardFilters` or
`EagleSelection` does not compile until the normalizer handles it. Without that, a new field would be dropped
from the normal form, and two queries that differ only in it would share one result.

**The query itself has no such guard.** `normalizeBoardCountQuery`, `normalizeBoardQuery` and
`normalizeEagleSelectionQuery` list the fields beside `filters` and `selection` by hand. A new required field
there does not compile until it is listed. A new **optional** one compiles and is dropped without a word.

### 3.2 The time-critical rule lives here

The `isTimeCritical` filter takes effect only together with at least one of a fixed list of other filters
(`isTimeCriticalFilterActive`). Alone, it is ignored.

That rule is applied in one place, the normal form (here): an inactive `isTimeCritical` is removed there. The
SQL condition and the query's dependencies, both in the service, read the normalized filters and hold no copy
of the rule, so they must never be given filters that were not normalized. The rule is in `utils` and not in
the service because the client's key must follow it too.

**The list of activating filters is fixed.** A new filter is not added to it because it looks like the ones
there. Adding one changes, for every client, which boards `isTimeCritical` takes effect on.

### 3.3 Sorted JSON

`stringifyWithSortedKeys` turns a value into JSON text with the keys of every object in sorted order, and
without the keys whose value is `undefined`. Two objects with the same content give the same text, whatever
order their keys were written in. The order of a list is kept.

`JSON.stringify` alone does not promise that: it writes keys in the order they were added.

### 3.4 The query key

A query key is the sorted JSON of the normal form.

| Function | Used by | Key |
|---|---|---|
| `getBoardQueryKey`, `getBoardCountQueryKey`, `getBoardFilterOptionsQueryKey` | the client, to tell whether a board's query changed | the sorted JSON text itself |
| `getQueryKey` in the service (`shared-query-registry.utils.ts`) | `SharedQueryRegistry` | a sha256 of the same text |

The two are never compared with each other: a key does not travel between the client and the service. What
they share is the normal form and the sorted JSON, so "the same query" means the same thing on both sides.

`characterType` is part of the normal form, so it is part of every key.

**Parse a query before computing its key.** `getBoardQueryKey` and `getBoardCountQueryKey` take a `BoardQuery` and a
`BoardCountQuery`, the schema's output. The client holds the input form, so it calls `boardQuerySchema.parse`
first. `getBoardFilterOptionsQueryKey` needs no parsing: no schema changes a value of the selection.

## 4. Changing this code

| Change | Where to go |
|---|---|
| A new filter | The skill `add-board-filter`. |
| A new group or sort option | The skill `add-group-or-sort-option`. |
| A new field in the eagle details (`EagleEntity`) | The skill `add-eagle-detail-field`. |
| A new operation, with its input and result types | The skill `add-graphql-operation`. |
| A new field on the query itself | Add it to the normalizer by hand (3.1), or two different queries share one result. |
| Another shape of `BoardResult` | `buildBoardTree` and the client, together (2.5). |

The service and the client read `models` and `utils` from their built output (`dist`), not from the source. After a
change, build before running tests: `npm run typecheck` and `npm run build:service` both do it. Until then the two,
and their unit tests, use the old version (`06-local-build-run-and-test.md`). The web app reads the source.
