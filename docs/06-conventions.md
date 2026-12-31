# Conventions

This document lists the rules the code of this repository follows, so that new code looks like the code
around it. Each rule says what it is and, where a reason is on record, why.

Two kinds of rule are kept apart:

- **A rule the code follows everywhere.** These were counted in the sources of `packages/service`,
  `packages/board-db`, `packages/models` and `packages/utils` on 2026-12-29. Each says what was found.
- **A rule the owner set.** These say so. Some are followed everywhere; where one is not, that is said too.

The stand-in packages `packages/client` and `packages/web` are not covered.

## 1. Names

The owner's rule: **a name is clear, meaningful, simple, and not general.** It applies to every name:
variables, functions, classes, files, metrics, SQL objects.

| Rule | Example | Not |
|---|---|---|
| A name says what the thing is in this system, not what kind of thing it is. | `eagleIds`, `queryKey` | `data`, `items`, `result`, `info` |
| No word that a reader needs explained. | `handledRows` | "batch", "processed" (both were rejected) |
| A boolean is the state it holds: `isX` or `hasX`. | `isFilterOptionsQuery` | `filterOptionsFlag` |
| A method that returns such a state is `getIsX()`. | `getIsChangePollingAvailable()` | `checkChangePolling()` |
| Name the state, not the mechanism that produces it. Avoid `verify`, `check`, `waitFor` in a name. | `isPollingAvailable`, `isFetchRequired` | `hasPollingPassedCheck` |
| Anything that is called has a verb name that reads like an action. This includes a GraphQL operation. | `fetchBoardCount`, `subscribeToEagleSearch` | `boardCountGetter` |
| A class is named for what it does or the area it serves, not for the type it returns. | `EagleSearchResolver`, `BoardQueryFetcher` | `EagleIdsRepository` |
| No long stacked names. If a name needs four nouns, the thing is probably two things. | `queryDependencies` | `changeBatchCountBeforeFetch` |

*Not followed today,* in two places:

- The database service has `Check` in one type name (`HealthCheckResponse`).
- Seven of the nine GraphQL operations have noun names (`board`, `boardCount`, `eaglesByIds`, ...). Only
  `searchEagleIds` and `updateEntityVersionSubscriptions` are verbs.

**Verbs in use.** New code uses the same verb for the same kind of action:

| Verb | Means | Example |
|---|---|---|
| `fetch...` | Reads from the database. | `fetchEaglePlanningNames` |
| `build...` | Makes a value from its arguments and touches nothing else, mostly SQL text. | `buildFilterConditions`, `buildCountStatement` |
| `subscribeTo...` | Opens a live query and returns the function that closes it. | `subscribeToBoardResults` |
| `normalize...` | Brings a query to its one normal form. | `normalizeBoardFilters` |
| `get...` | Returns something already held or computed from its arguments, with no database read. | `getCountQueryDependencies` |
| `on...` | Is called when something happens. | `onDatabaseChanges` |

**Why these rules.** The service has to be readable by a developer who goes through it for the first time.
The naming rules were set by the owner over several reviews, each time after rejecting names built on a
mechanism or on jargon.

## 2. Files and folders

**A folder is a part of the domain, not a kind of file.** `board/sql`, `eagle-selection`, `eagles/lookup`,
`database/change-log`. There is no `types` folder, no `utils` folder and no `helpers` folder.

**A file name ends in what the file holds.** File and folder names are lower-case words with dashes.

| Ending | Holds |
|---|---|
| `.types.ts` | Types and interfaces only. No values. |
| `.constants.ts` | Constant values. In `packages/models`, also the type of the same name as a constant object (`docs/05-packages.md` 2.4). |
| `.utils.ts` | Functions that keep no state. |
| `.schemas.ts`, `.schema.ts` | zod schemas. |
| `.queries.ts` | Functions that run SQL and return rows. |
| `.sql.ts` | Functions that build SQL text and its parameters. They run nothing. |
| `.resolver.ts` | A GraphQL resolver class. |
| `.module.ts`, `.controller.ts`, `.tokens.ts`, `.lifecycle.ts`, `.options.ts`, `.factory.ts`, `.registry.ts`, `.metrics.ts` | The piece that the ending names. |
| no ending but `.ts` | Most often one class, or one function that is a part's entry point, named as the file is. Not always: `metrics.ts` holds a list of metrics, and `migrations-config.ts` and `knex-migrator-config.ts` of `packages/sql-migrations` export more than one thing. |

**Types live next to what they describe.** The types of `board-filters.sql.ts` are in
`board-filters.sql.types.ts`, in the same folder. *Found:* no `type` or `interface` is declared outside a
`.types.ts` file, except the five types in `packages/models` that share a name with their constant object and
sit beside it.

**Most tests mirror the sources.** The test of `src/board/sql/board-filters.sql.ts` is
`test/board/sql/board-filters.sql.spec.ts`. Small files of one folder share a spec (`resolvers.spec.ts`,
`subscription-streams.spec.ts`), and the grouping SQL is tested through `board-query.sql.spec.ts` and on the
test database. A test that needs a database ends in `.integration.spec.ts` and
is not part of `npx vitest run`.

## 3. TypeScript

### 3.1 Followed everywhere

| Rule | Found |
|---|---|
| Functions are constants holding arrow functions: `export const buildX = (...) => ...`. | No `function` declaration. |
| Fixed sets of values are constant objects with `as const` and a type of the same name, not `enum`. | No `enum`. See `docs/05-packages.md` section 2.4. |
| No `any`. | None. |
| Named exports only. | No `export default`. |
| `import type` for an import that is only a type. | Throughout. |
| Fields of a type that are not reassigned are `readonly`; lists that are not changed are `readonly T[]`. | Throughout the `.types.ts` files. |
| The compiler is strict, and also refuses an unused local, an unused parameter, a `switch` case that falls through, and an override without `override`. | `tsconfig.base.json`. |

### 3.2 Let the compiler keep lists complete

When a list must hold an entry for every member of a type, write it so that a missing entry does not compile:

```ts
export const FILTER_FIELDS: Readonly<Record<keyof BoardFilters, readonly EagleBoardRowColumn[]>> = { ... };

const VALUE_FILTER_COLUMNS = [ ... ] as const satisfies readonly ValueFilterColumn[];
```

`Record<Key, ...>` forces every key. `satisfies` checks the shape and keeps the exact values. A new filter,
group option, sort option or kind of shared query is found by the compiler this way, wherever such a list
exists. Where no such list exists, a skill's check script covers it (section 9).

### 3.3 No inline types (owner's rule)

An object shape or a union of literal values is never written inside a signature, a generic argument or a
cast. It gets a name, in the neighbouring `.types.ts` file.

```ts
// not this
const readBoard = (kind: 'board' | 'count'): Promise<{ total: number; rows: BoardRow[] }> => ...

// this, with the two types named in the neighbouring .types.ts file
const readBoard = (kind: BoardQueryKind): Promise<BoardRowsResult> => ...
```

One exception is approved: `fetchRows<{ id: string }>`.

**Why.** A named type tells the reader what the value is; an inline shape only tells them what it contains.

### 3.4 No code for a case that cannot happen (owner's rule)

No check, no error code, no fallback and no "recover" path for a case this system cannot produce. Softer
handling of an impossible case is still handling it.

Sort a case before writing a branch for it:

| The case | What to write |
|---|---|
| Cannot happen. | Nothing. Plain code, no branch. |
| Can happen, and the plain code already gives the right result. | Nothing. |
| Can happen and needs handling: bad input from a client, a database error, a wrong setting, a race at shutdown. | The branch, and it should be clear which real case it is for. |

A case is not "can happen" only because a type allows it. When it is unclear which row a case belongs to,
ask the owner; do not add the branch to be safe.

**Example.** `removeVersionStream` reads the socket's entry with `!` and no check. It is called only when a
stream that was added closes, so a missing entry cannot happen.

### 3.5 No comments in TypeScript sources (owner's rule)

Names and types carry the meaning. The one comment the owner asked for is the `orConditions` note in
`eagle-selection.sql.ts`.

The sources of `packages/board-db/src` hold no comment.

SQL files are different: see section 5.

### 3.6 Classes

A class is used where NestJS injects it, or where an object holds state over time (`SharedQuery`,
`DatabaseChangeMonitor`, `QueryUpdatesStream`). Everything else is a function in a `.utils.ts`, `.sql.ts` or
`.queries.ts` file. Do not wrap functions that keep no state in a class.

## 4. Errors and input

- **An input with rules of its own is parsed by a zod schema** through `parseGraphQLInput`. Five operations
  have none, because the GraphQL schema already says all there is to check
  (`docs/04-board-api-service.md` 7.5). A failed parse becomes
  a `GraphQLError` with the code `BAD_USER_INPUT` and the path of each problem.
- **Schemas are built from `@herd/models`** where a schema for the shape exists there, not written again.
- **An error that a client is meant to act on has a code** in capitals with underscores, such as
  `ENTITY_VERSION_CHANGES_STREAM_REQUIRED`.
- **`GraphQLError` belongs to `src/api`.** One file outside it throws one today
  (`entity-version-subscriptions.ts`). Do not add another.

## 5. SQL

### 5.1 SQL the API service builds

- **Every value is a bound parameter** (`parameters.bind(value)`). A value is never joined into the SQL text.
- **A text match escapes `%` and `_`** with `toContainsPattern`, so they are ordinary characters.
- **In a board statement, a flat-row column is written through `EAGLE_BOARD_ROW_COLUMN`,** not as a text of
  its own. The metadata check finds the columns a statement reads by this. *Not followed* in two statements
  the metadata check does not cover: `bank-eagle-ids.queries.ts` and the outer select of
  `filter-options.sql.ts` (otter, fang, tangle and tangle reason) write column names as text.
- **Every column a statement reads is declared** in the query's dependencies. See
  `docs/04-board-api-service.md` section 4.2.

### 5.2 SQL the database service installs

- **The migration folders are the output of the board kit** (`migrations-opencode/board-kit`) and are never
  edited by hand. A change is made in the kit's template and rendered again. See `docs/03-board-db.md`
  section 4.
- **A folder is named** with a number, an underscore, and lower-case words with underscores:
  `1796256000011_board_maintenance`. It holds `up.sql` and `down.sql`, and it has a line in
  `sql/migrations.json`.
- **`down.sql` removes what `up.sql` creates,** and begins with a comment that says what it undoes.
- **SQL files carry comments** that say what a definition does and why: a later reader has only the file to
  learn it.
- **Names are lower-case with underscores.** Everything the Board owns is in the schema `board`.
  A trigger function is `board.on_<table>_change`.
- **Every name inside a function is written with its schema,** and a `SECURITY DEFINER` function sets
  `search_path = pg_catalog, pg_temp`.
- **A function is defined whole in one migration.**
- **No file sets a lock timeout.** The database service sets `lock_timeout` on the migration transaction, from
  `HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS`, so every migration fails on a busy table instead of waiting
  without end behind writers. A file run by hand, outside the service, waits without a limit.
- **A value the service decides reaches the SQL as a setting of the migration transaction.** The file reads it
  with `current_setting`, and has no value of its own: `board.eagles_per_build_chunk` in `board_initial_build`.

## 6. Tests

- **A test name is a sentence that says what the code does:** `shares one in-flight fetch between listeners
  that arrive together`. Not the function's name, and not "should work".
- **A test must be able to fail.** A test that only repeats a constant, or checks that a mock was called with
  what the source passes it, was removed from this repository and is not added again.
- **Tests follow the code.** When code is rightly removed or simplified, its tests are rewritten or deleted. A
  test that would have to change is not a reason to keep code.
- **Unit tests** run with `npx vitest run`. **Integration tests** need a disposable database and run only
  when the owner asks.

## 7. Formatting

Prettier decides, with the settings of `.prettierrc.json`: single quotes, trailing commas everywhere, semicolons,
a line width of 110. There is no
separate linter.

Many files have Windows line endings, and a change keeps the line endings the file has. The Prettier settings
name no line ending, so `npm run format` writes every file with Unix endings. Until that is settled, format
only the files you changed: `npx prettier --write --end-of-line auto <files>`.

## 8. What is left to the other services

In production the logger, the metrics and the authentication are the organisation's own services. In this
repository they are simple stand-ins. Do not improve them, do not pass them through more layers, and do not
clean them up: that work is thrown away when they are replaced.

## 9. Checks that hold the conventions

| Command | Holds |
|---|---|
| `npm run typecheck` | The compiler rules, the complete lists of 3.2, the metadata check (each statement reads only declared columns, and the flat row's column list is the same everywhere), and the list checks: a filter in every place, the API enums against the models, the operations against the resolvers. |
| `npx vitest run` | The unit tests. |

Nothing checks the rules of sections 1, 3.3, 3.4 and 3.5. They are held in review.
