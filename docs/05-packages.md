# The shared packages

This document explains the design of the two packages that the service and the client both use,
`packages/models` and `packages/utils`, and says in short what `packages/client` and `packages/web` are.
Read `01-overview.md` first.

> **Names.** Every name in `backticks` is a name in the code and is translated when the document moves to the
> actual repository.

## 1. Why two shared packages exist

The client builds a query and the service runs it. Both must agree on three things:

- **What a query looks like**: its fields and their allowed values.
- **What a result looks like.**
- **When two queries are the same query.** The service shares one running query between clients that asked
  the same question. The stand-in client uses the same test to tell whether a board's query really changed.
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

**What a client sends is defined as a zod schema, and its type is derived from the schema:**

```ts
export const eagleSelectionSchema = z.object({ ... });
export type EagleSelection = z.output<typeof eagleSelectionSchema>;
```

There is one definition. The check that runs on a request and the type the compiler uses cannot drift apart.
The service validates every board, count, filter-options and search request with these schemas; a bank
request is checked by GraphQL only
(`04-board-api-service.md`, section 7.5).

**What the service sends back is a plain TypeScript interface**, such as `BoardResult` or `EagleEntity`. The
service builds these itself, so nothing validates them at run time.

### 2.3 A schema can change the value, not only check it

Some schemas convert what the client sent into the form the rest of the code works with. The type everyone
uses is the schema's **output**, so the code below the API never sees the raw form.

| Field | The client sends | The code gets |
|---|---|---|
| `latestEventAt` | `[]`, `['true']`, `['false']`, or two texts (the client sends ISO times; the schema does not check their form) | nothing, `{ isPresent }`, or `{ from, to }` |
| `remark`, `clan` | a text, possibly empty | the text, or nothing when it is empty |
| `mooseCodes` | a list of texts | the list without its empty texts |
| `hasPartner`, `isAlternativeOptions` | a list of booleans, as the original API takes it | `true` or `false` for `[true]` or `[false]`; nothing for both values or an empty list |

The schemas check shape and allowed values only. They hold no rule on values the client produces itself:
a repeated `groupBy` option, a polygon with fewer than three corners, or a point outside the map is accepted
(commit `777fd1d`).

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
- `rootGroupIds`: the top-level groups, in order.
- `eagleIds`: the eagles in order, for a board with no grouping. Empty when the board is grouped.
- `total` and `limitedCount`: how many eagles match, and how many the result holds after the result limit.

A group has two counts: `eagleCount`, the eagles of the group that are in this result, and `fullEagleCount`,
the eagles of the group before the result limit.

**Why this shape.** It matches the original service, which the client is built against. The client is the
only thing that depends on it (owner, 2026-12-29). It was not chosen anew here, and it may be changed together
with the client if another shape proves better.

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

The normal form is also what the service runs. `SharedQueryRegistry` normalizes first and passes the normal
form to the SQL builders, so the key and the SQL are always computed from the same value.

Both normalizers end with `satisfies Record<keyof ..., unknown>`. A new field in `BoardFilters` or
`EagleSelection` does not compile until the normalizer handles it. Without that, a new field would be dropped
from the normal form, and two queries that differ only in it would share one result.

### 3.2 The time-critical rule lives here

The `isTimeCritical` filter takes effect only together with at least one of a fixed list of other filters
(`isTimeCriticalFilterActive`). Alone, it is ignored.

That rule is applied in one place, the normal form (here): an inactive `isTimeCritical` is removed there. The
SQL condition and the query's dependencies, both in the service, read the normalised filters and hold no copy
of the rule, so they must never be given filters that were not normalised. The rule is in `utils` and not in
the service because the client's key must follow it too.

**Why the filter depends on the others.** The behaviour matches the original service, which applies this
filter only behind the same gate. It was not chosen anew here. The list of activating filters is therefore the
original's list: a filter is added to it only if the original has it there.

### 3.3 Sorted JSON

`stringifyWithSortedKeys` turns a value into JSON text with the keys of every object in sorted order, and
without the keys whose value is `undefined`. Two objects with the same content give the same text, whatever
order their keys were written in. The order of a list is kept.

`JSON.stringify` alone does not promise that: it writes keys in the order they were added.

### 3.4 The query key

A query key is the sorted JSON of the normal form.

| Function | Used by | Key |
|---|---|---|
| `getBoardQueryKey`, `getBoardCountQueryKey`, `getBoardFilterOptionsQueryKey` | the stand-in client, to tell whether a board's query changed | the sorted JSON text itself |
| `getQueryKey` in the service (`shared-query-registry.utils.ts`) | `SharedQueryRegistry` | a sha256 of the same text |

The two are never compared with each other: a key does not travel between the client and the service. What
they share is the normal form and the sorted JSON, so "the same query" means the same thing on both sides.

`characterType` is part of the normal form, so it is part of every key.

## 4. `packages/client`

**To fill in the actual repo:** this package is a stand-in for the real client, which is a different code
base. It exists so the service can be run and tested from a browser. Describe the real client here instead.

| Folder | Holds |
|---|---|
| `transport` | The WebSocket connection and the GraphQL calls. |
| `subscriptions` | Keeping a set of subscriptions open, and the retry policy. |
| `connection` | The connection state. |
| `state` | The boards store: actions, reducer, selectors, saved boards, board rows. |
| `eagle-views` | The cache of eagle data, the visible range, and the entity version subscriptions. |
| `filter-options` | The filter options state. |
| `effects` | The streams that connect the store to the transport. |
| `angular` | The provider that installs all of this in an Angular app. |
| `diagnostics`, `models` | Client diagnostics; the client's own view types. |

## 5. `packages/web`

**To fill in the actual repo:** this is a stand-in Angular app that shows boards on top of `packages/client`.
Describe the real application here instead, or remove this section.

| Folder | Holds |
|---|---|
| `launcher` | The start screen and its example boards. |
| `board` | The board component, its layout and scrolling. |
| `card` | One eagle's card. |
| `map` | The map view of a board's eagles. |
