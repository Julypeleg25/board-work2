# The Board API service: how live queries are designed

This document explains the design of `packages/service`: how it keeps every open board current, and how the
code is divided to do that. Read `01-architecture-overview.md` first.

Sections 3 to 5 cover the board, count, filter-options and search subscriptions. Section 6 covers the entity
stream (`entityVersionChanges`), and section 7 the GraphQL layer in front of both.

## 1. The problem

Many clients hold boards open. Each board is a query over `board.eagle_row`: a selection, filters, grouping
and a sort. The data changes all the time. Each client must see its board change shortly after the data does.

Three things make this hard:

- **The service cannot be told about a change.** It reads from a read replica and cannot write. It has to
  find out by itself what changed.
- **Most changes do not matter to most boards.** Running every open query on every change would load the
  database for nothing.
- **Many clients ask the same question.** Running the same SQL once for each of them is waste.

The design answers each one: the service **polls a change log**, **matches each change to the queries it can
affect**, and **shares one running query** between all clients that asked the same question.

## 2. The design in one picture

```mermaid
flowchart TD
  DB[(board.change_log)] -->|every 250 ms| M[DatabaseChangeMonitor]
  M -->|changes| L[EaglesLifecycle]
  L --> R[SharedQueryRegistry]
  R --> N[QueryChangeNotifier]
  N -->|invalidate| Q[SharedQuery]
  Q -->|fetch| F[BoardQueryFetcher]
  F -->|SQL| ROW[(board.eagle_row)]
  Q -->|result, only if changed| S[QueryUpdatesStream]
  S --> C[Client]
  RES[Resolver] -->|subscribe| R
```

A change never carries data to a client. It only marks queries as out of date. An out-of-date query runs its
SQL again, and its new result is sent only if it differs from the last one.

## 3. Finding out what changed

**Code:** `src/database/change-log/`.

### 3.1 Poll a table

`DatabaseChangeMonitor` reads `board.change_log` every 250 ms (`POLL_INTERVAL_MS`). The database writes that
table inside the same transaction that changes a flat row, so a row in the log means a committed change.

Each log row becomes a `ChangeEvent`:

| Field | Meaning |
|---|---|
| `kind` | What changed: an eagle's flat row (`EAGLE`), a preset (`FINDER_SELECTION`), or a row of another source table (`SOURCE_ROW`). |
| `changedId` | The eagle's id, for an eagle change. |
| `changeKeys` | Texts such as `fox:12` or `eagle:7` that a query can depend on. See 4.1. |
| `queryImpact` | Bit flags that say who must hear about it: board queries, the entity stream, filter options (`QUERY_IMPACT`). |
| `changedFields` | The flat-row columns that changed. An insert or a delete has no such list. |

**Why polling.** It follows from the choice to read a replica. PostgreSQL's `LISTEN` does not work on a
replica: notifications are not carried over replication. A table is, so a row in `board.change_log` reaches
the replica together with the data it describes, and in the same order. The service therefore hears about a
change only once the changed data is there to read.

**Why a replica.** The service reads a read replica by choice, not because the infrastructure requires it.
The reads of every open board stay off the primary, where the replicator writes and the triggers run inside
the writers' transactions, so reads cannot slow the writers down. A read-only connection also means the
service cannot change data. The cost is that replication lag is added to the time until a board shows a
change.

### 3.2 Read by transaction, not by last row seen

The obvious way to poll is to remember the highest `sequence` seen and ask for the rows after it. That loses
changes. A row gets its `sequence` when it is inserted, but it becomes visible only when its transaction
commits. A transaction that inserted early and committed late appears *below* the highest sequence already
seen, and would never be read.

So each log row also stores the id of the transaction that wrote it (`transaction_id`), and a poll does this
(`fetchChangeLog`):

1. Ask the database for the oldest transaction that is still open now.
2. Read every log row written by a transaction at or after the oldest one that was open **at the previous
   poll**. Any transaction that could have committed since then is in that range.
3. Drop the rows already handed out last time (`previousSequences`).
4. Keep, as the cursor for the next poll, the answer of step 1 and the sequences just read.

Both statements run in one read-only, repeatable-read transaction, so they see the same moment.

Nothing is missed because the range starts at the oldest transaction that was open at the previous poll:
every transaction that had not yet committed then has that id or a later one, so its rows are in the range
whenever it commits.

The price is that rows are read more than once while an old transaction stays open. The set of remembered
sequences holds the rows of the last poll only; but while one transaction stays open, every poll reads all
rows since it began, so the read and the set grow until it ends.

A poll waits 250 ms after the previous one **ended**. Polls never overlap.

### 3.3 Its own connection

The monitor has a database pool of its own with one connection and a 5 second statement timeout
(`DATABASE_CHANGE_MONITOR_POOL`). Board queries use a different pool (`DATABASE_READ_POOL`). A burst of slow
board queries can therefore use up the read pool without delaying the poll.

### 3.4 When polling fails

A failed poll is logged and retried after one second. While polling is down, `getIsChangePollingAvailable()`
is false and **no shared query fetches**: a result fetched now could not be kept current. For a failure shorter
than 10 seconds the cursor is kept, so the first successful poll delivers everything that was missed, and then
the waiting queries resume (`onPollingAvailable`).

This catch-up is from the change log, not by fetching everything again. When polling returns, a query
fetches only if it was already out of date or one of the missed rows affects it. A fetch that fails while
polling is down is not retried on a timer: it waits for polling to return.

**When polling stays down, the clients are sent away.** A short failure is bridged as above. Once 10 seconds
have passed since the last successful poll (`POLLING_OUTAGE_DELAY_MS`), each failed poll closes every open
socket with close code 1013, "try again later". If no poll has succeeded yet, the 10 seconds count from the
start. The code is `onPollingOutage`, `WebSocketConnections.closeAll` and `TRY_AGAIN_LATER_CLOSE_CODE`.

The reasons:

- Until then the clients of this pod sat on results that no longer changed, with nothing telling them. A
  closed socket is something a client can act on: the `graphql-ws` client reconnects after this code.
- `/readiness` is already 503 (7.9), so a reconnecting client is given another pod, where there is one.
- On each such poll the service also forgets what it knew. It drops its change-log cursor, marks every
  shared query out of date (`invalidateAllQueries`) and requests the version of every watched eagle again
  (`requestAllEntityVersions`). When polling returns, the next poll starts at the oldest transaction that is
  open at that moment, so it may also read some rows written before it. That is harmless: everything that is
  still open is fetched again anyway.

So an outage longer than those 10 seconds cannot leave a missed change behind, whatever the cleanup deleted
meanwhile, and whether or not a socket had finished closing. Only a shorter gap relies on the change log
(`docs/08-change-impact-reference.md` 2.1).

The sockets are closed again at every failed poll, once a second, so a client that connects to the pod
during the outage is sent away too. When every pod has lost the replica, clients reconnect and are closed in
a loop until it is back; how often depends on the client's retry settings.

### 3.5 The monitor does not know who listens

`DatabaseChangeMonitor.start()` receives its listeners as an argument. `EaglesLifecycle` is the one place that
connects the monitor to the two things that react to changes: `SharedQueryRegistry` and
`EntityVersionSubscriptions`. The monitor depends on neither.

## 4. Matching a change to the queries it can affect

**Code:** `src/board/shared-queries/query-change-notifier.ts`, `src/board/query-dependencies/`,
`src/eagle-selection/eagle-selection-keys.utils.ts`.

The match has two steps. The first is a map lookup that discards almost every query. The second is a precise
check on the few that remain.

### 4.1 Step one: keys

A **key** is a short text made of a kind and an id: `fox:12`, `owl:3`, `boar:5`, `wolf:8`, `hawk:2`,
`elephant:4`, `eagle:7`, `preset:9`.

- **A query depends on the keys of its selection.** A board that selects foxes 12 and 13 depends on `fox:12`
  and `fox:13` (`getEagleSelectionDependencyKeys`).
- **A change carries the keys of the eagle's row, before and after.** When an eagle moves from fox 12 to fox
  14, the change carries both `fox:12` and `fox:14`. This is why a board that just *lost* an eagle is told.

`QueryChangeNotifier` keeps a map from each key to the queries that depend on it. For each change it looks up
the change's keys and gets the candidate queries. A query whose selection has nothing in common with the
changed eagle is never looked at.

This works because a selection is never empty: a query with no selected ids matches no eagle
(`hasSelectedIds`).

Two parts of a query are not covered by the keys above:

- **Filter options have one more key, `options:*`.** Every filter-options query with a selection depends on
  it (`getFilterOptionsDependencyKeys`). The database writes it when an otter is added or removed,
  or its name changes.
- **`campaignId` has no key.** It is part of the selection, but it only narrows the eagles the other ids
  select. A selection that holds nothing but a `campaignId` matches no eagle.

### 4.2 Step two: fields

A candidate query is then checked with `isQueryImpactedByChange`. First, a change must be meant for the query:
a change without the `BOARD` bit in `queryImpact` is ignored. The one exception is the last point below, a
filter-options change for a filter-options query. Then:

- **An eagle change** affects the query only if one of the changed columns is a column the query uses. An
  insert or a delete, which has no list of changed columns, always affects it.
- **A preset change** always affects it.
- **A source-row change** affects it only if one of the change's keys is a key the query depends on for its
  labels: the query groups by wolf or by hawk and selected that wolf or hawk. The database marks only
  wolf and hawk name changes for board queries; every other source-row change reaches the board through the
  flat row, as an eagle change.
- **A filter-options change** affects every filter-options query that depends on its key.

The columns a query uses are computed from its normal form into `QueryDependencies`
(`getBoardQueryDependencies`): the columns of its selection, of each **active** filter, of its sort, and of
its grouping. A board sorted by `MOOSE_CODE` with no filter on `remark` does not fetch again when a remark
changes.

The other kinds use fewer columns:

| Kind | Columns it depends on |
|---|---|
| Count and search (`getCountQueryDependencies`) | Its selection and its active filters. |
| Filter options (`getFilterOptionsQueryDependencies`) | Its selection, and the columns of the lists read from the flat row: `OTTER_ID`, `FANG`, `TANGLE` and `TANGLE_REASON`. Never the filters. |

**Grouping by wolf, hawk or boar depends on the selection too** (`getGroupFields`). With selected wolves, a
board grouped by wolf uses the column of wolf ids; without them, the column of wolf names. Hawk works the same
way. Grouping by boar uses the boar's name, and with selected boars its other columns in `GROUP_FIELDS` too.

The mapping from each filter, sort and group option to its columns is in
`query-dependencies.constants.ts`. The types make it complete: `FILTER_FIELDS` is a record over every key of
`BoardFilters`, so a new filter does not compile until its columns are listed.

### 4.3 Presets: keys that are known only after the fetch

A selection can name a preset. A preset is a stored list of fox, owl and boar ids, read from `herd.preset`
when the query runs. So the query depends on keys it does not know before its first fetch, and that can
change when the preset changes.

The design:

- `BoardQueryFetcher` expands the presets and runs the board SQL **in one transaction**, so both see the same
  moment. It returns the result together with the expanded preset selection.
- After every fetch, `SharedQuery` replaces its registered keys with the ones the fetch used
  (`updateDependencyKeys`).
- If the fetch brought **new** keys, and any change arrived while it ran, the query marks itself out of date
  again. A change for one of the new keys may have arrived before the query was registered under it, and
  would have been missed.

## 5. One running query for everyone who asks the same thing

**Code:** `src/board/shared-queries/`.

### 5.1 The registry

`SharedQueryRegistry` holds one map of running queries for each kind: board, count, filter options and eagle
search. A subscription does this:

1. Bring the query to its normal form (`normalizeBoardQuery` and its siblings, in `packages/utils`), so that
   two queries that mean the same thing are equal.
2. Compute the key: a sha256 of the normal form. `characterType` is part of it, although no SQL reads it: two
   boards that are equal except for their character type do not share a query.
3. Use the `SharedQuery` under that key, or create it.
4. Add the caller as a listener. The call returns a function that removes the listener.

A listener that joins a query that already has a result gets it at once, with no SQL.

### 5.2 The shared query

`SharedQuery` owns one query's state: its latest result, its listeners, and whether it is out of date. Its
rules:

| Rule | Why |
|---|---|
| It fetches when it has no result, or is out of date. | Nothing else triggers SQL. |
| One fetch at a time. | A change that arrives during a fetch only sets the out-of-date flag, and the query fetches once more when the fetch ends. A hundred changes during one fetch cause one more fetch. |
| The flag is cleared when a fetch **starts**. | So a change that arrives during the fetch is not lost: it sets the flag again. |
| A new result is compared with the last one (`deepEqual`). An equal result is not sent. | Many changes that pass the match in section 4 still do not change the result. |
| A failed fetch is retried after one second (`FAILED_FETCH_RETRY_DELAY_MS`) and keeps the query out of date. | The listeners keep the last good result meanwhile. |
| A fetch reads in one read-only, repeatable-read transaction. | The result is one moment of the database. A change committed after the fetch began may be missing from it; the rule "one fetch at a time" covers that. |
| No fetch while change polling is down. | See 3.4. |
| When the last listener leaves, the query disposes itself. | A query nobody watches costs nothing. |

**Disposing** cancels a running fetch, unregisters the query from the notifier and removes it from the
registry. The cancelled fetch is neither logged as a failure nor retried.

**Why a running fetch is not cancelled when a change arrives.** Cancelling would have two
gains: the client would not be sent a result that may already miss the change, so it would build the board
once and not twice, and the database would not finish a query whose result is about to be replaced. The
service still does not cancel, for two reasons:

- **A busy board would freeze.** If changes arrive faster than the query finishes, every attempt is cancelled
  before it ends and the client gets nothing until the changes stop. With a query of 800 ms and a change every
  300 ms, cancelling sends no result at all; not cancelling sends one every 800 ms.
- **The result that is sent is only slightly old.** It was correct when its fetch began, and the newer one
  follows right after.

The price is the client's work of building a board twice, which counts where the client is slow to draw.

A shared query registers itself with the notifier and unregisters itself. The registry never touches the
notifier's maps for it.

### 5.3 The whole result is sent, not a difference

Every message to a client is the complete result. The client replaces what it shows and needs no logic to apply
changes, and a client that missed a message is correct again at the next one (5.4 relies on this).

### 5.4 A slow client gets the newest result only

`QueryUpdatesStream` is what the GraphQL layer reads from. It holds **one** pending result. If two results
arrive before the client took the first, the first is replaced. A slow client skips intermediate results; it
does not build up a queue in the service's memory.

### 5.5 Cancelling

Each fetch gets an `AbortSignal`. When the query is disposed, or the service shuts down, the signal fires and
`withReadOnlyTransaction` ends the database connection. Every connection of the service sets
`client_connection_check_interval` to one second, so the server notices the closed connection and stops the
running SQL within about a second instead of finishing it.

## 6. The entity stream

**Code:** `src/eagles/entities/`, `src/api/graphql/subscriptions/entity-version-updates-stream.ts`,
`src/api/graphql/resolvers/eagle-entity.resolver.ts`.

A board result holds eagle ids only. The data of one eagle (what a card shows) is fetched with `eaglesByIds`,
from the source tables. The entity stream tells a client when an eagle it shows has changed, so it knows to
fetch it again.

### 6.1 Versions, not data

The stream sends pairs of an eagle id and a **version**. It never sends the eagle's data.

The version is an md5 of the eagle's data as JSON, computed in the database. `eaglesByIds` and the version
fetch are built from the same SQL (`EAGLE_ENTITY_DATA_SQL`), so the version changes exactly when what
`eaglesByIds` returns for that eagle changes. A missing eagle has the version `null`.

The service learns from the change log that a watched eagle may have a new version (6.5). A write that changes
nothing but `updatedAt` is not reported there. That, and why the whole `pelt` is compared, is in
[decision 011](decisions/011-eagle-details-stay-in-the-source-tables.md).

**Why versions.** One eagle's data is large, and a client can watch more eagles than it shows. With
versions, the client fetches data only for an eagle whose version changed and that it still shows. A change
the user does see therefore takes two steps: the version message, then the fetch.

### 6.2 One stream for each socket, and a mutation that says what to watch

A client opens `entityVersionChanges` once on its WebSocket. The stream starts with nothing to watch. The
client then calls `updateEntityVersionSubscriptions` on the same socket, as often as it likes, with two lists:
`entitiesToWatch` and `entityIdsToUnwatch`.

`EntityVersionSubscriptions` keeps two maps:

| Map | Holds |
|---|---|
| `subscribersBySocket` | For each socket: its stream, and the version the client is known to have of each eagle it watches. |
| `subscribersByEntityId` | For each watched eagle: the subscribers that watch it. |

The socket object itself is the key. The resolver gets it from the GraphQL context (see 7.3). A mutation that
arrives on a socket with no open stream is refused with the error code `ENTITY_VERSION_CHANGES_STREAM_REQUIRED`.

One call applies both lists. It first unwatches, then watches, so an id in both lists ends up watched. It
returns how many eagles the socket watches after the call.

The ids are sent by a mutation, and not when the stream is opened, on purpose. What a client watches changes
all the time, as the user scrolls or opens and closes boards. With the mutation, each change is one small
message on the open socket, and the service adds and removes a few ids. With ids at subscribe time, each
change would close and reopen the stream and rebuild the socket's whole watch list.

The service assumes one stream for each socket. When a second stream opens on the same socket,
`addVersionStream` closes the first, which releases its watch list, and the second starts with an empty one.

### 6.3 Known versions: when a version is sent

Each entry of `entitiesToWatch` carries the id and, optionally, the version the client already has. The
service stores it as the **known version** of that eagle for that subscriber.

A version is sent to a subscriber only when the fetched version differs from its known version. Then the
known version is replaced by the sent one. So:

- A client that watches an eagle with the version it just fetched hears nothing until the eagle changes.
- A client that watches with no version always gets the current version once.
- Two subscribers that watch the same eagle with different known versions are each handled on their own.

### 6.4 The version fetcher

There is one `EntityVersionFetcher` for the whole service. It has a set of eagle ids waiting to be fetched
(`queuedEntityIds`) and its rules mirror those of a shared query:

| Rule | Why |
|---|---|
| One fetch at a time. | Ids requested during a fetch wait in the set and all go into the next fetch. Many requests become one SQL query, and an id requested twice is fetched once. |
| A failed fetch puts back the ids that are still watched, and is retried after one second. | No request for a watched eagle is lost, and nothing is fetched again for an eagle nobody watches. |
| No fetch while change polling is down. | As in 3.4: a version fetched now could not be kept current. The waiting ids are fetched when polling is back (`fetchIfRequired`, called by `resumePendingFetches`). |
| An eagle that stops being watched while it waits for its first fetch is still fetched once. | Nothing removes an id from the waiting set. Its result finds no subscriber and is dropped. |

It fetches versions only, with one query for all the ids, through `DatabaseQueryFetcher` on the read pool.

The fetcher does not know about subscribers. It gets two callbacks at construction: one receives the fetched
versions, the other answers whether an eagle is still watched, and is used only to queue ids again after a
failed fetch. `EntityVersionSubscriptions` owns both and does the comparison of 6.3.

### 6.5 Reacting to changes

`EaglesLifecycle` hands every batch of changes to `EntityVersionSubscriptions.onDatabaseChanges`:

- A change without the `ENTITY_DATA` bit in `queryImpact` is ignored.
- An eagle change (`EAGLE`) for a watched eagle requests that eagle's version.
- A source-row change with the key `entities:*` requests the version of **every** watched eagle. The database
  writes that row after a rebuild of the flat table.

A change never says what the new version is. As with board queries, it only says what to fetch again.

### 6.6 The stream to the client

`EntityVersionUpdatesStream` holds a map of pending versions by eagle id. One message to the client is the
list of everything pending. If an eagle changes twice before the client reads, the client gets the newer
version only. Unwatching an eagle removes its pending version, so a client is not told about an eagle it just
stopped watching.

When the stream closes, the resolver calls `removeVersionStream`, which releases everything that socket
watched.

`characterType` is a required argument of the stream. The resolver does not read it.

## 7. The GraphQL layer

**Code:** `src/api/graphql/`, `src/api/http/`, `src/app/app.module.ts`, `src/main.ts`.

### 7.1 The schema is a file

The API is written in `schema.graphql`. `GraphQLModule` loads it (`typePaths`), and each resolver method is
bound to a field by name, for example `@Subscription('board')`. The TypeScript types of inputs and results
come from `packages/models`, not from generated code.

The file reaches `dist` only through `scripts/copy-assets.mjs`, which `npm run build:service` runs.

### 7.2 Two ways in, one schema

| Transport | Served by | Used for |
|---|---|---|
| HTTP `POST /graphql` | Apollo, on Fastify | Queries. |
| WebSocket `/graphql` | The GraphQL module's own subscription support, with the `graphql-ws` protocol, on the same HTTP server | Subscriptions, and `updateEntityVersionSubscriptions`. |

Both transports are set up in one place, `GraphQLModule.forRootAsync` in `app.module.ts`, so they serve the same
schema and resolvers. The service has no WebSocket server of its own. What it adds to the WebSocket side is
three hooks, built by `createGraphQLWebSocketOptions` in `graphql-websocket.options.ts`:

| Hook | What the service does in it |
|---|---|
| `onConnect` | Counts an opened connection, and adds its socket to `WebSocketConnections`. |
| `onClose` | Counts a closed connection, with its close code, and removes its socket. |
| `onNext` | Shapes the errors of every result before it is sent (7.7). |

### 7.3 What the service keeps for a socket

The service keeps one thing of its own for a socket: `WebSocketConnections` holds the set of open sockets,
only so that all of them can be closed when polling stays down (3.4).

`getGraphQLContext` builds the GraphQL context for both transports. Over the WebSocket it takes the socket
from what `graphql-ws` passes along; over HTTP the socket is `undefined`. Resolvers read it with
`@Context('webSocket')`. Only the entity stream uses it, as the key in 6.2. This is why
`updateEntityVersionSubscriptions` must be sent over the WebSocket: sent over HTTP it has no socket and is
refused.

Board subscriptions keep no state by socket. Each subscription is one stream with one listener on a shared
query.

### 7.4 Limits

| Limit | Value | Where |
|---|---|---|
| Size of one HTTP request body | 16 MiB | `MAX_REQUEST_SIZE_BYTES`, as Fastify's `bodyLimit` in `main.ts` |
| Size of one WebSocket message | not set by the service, on purpose | The default of the `ws` library applies. |
| Eagles in one result of `board` | `HERD_BOARD_RESULT_LIMIT`, default 10,000 | `BoardQueryFetcher` |

The result limit is for `board` only. `searchEagleIds` and the lists of `boardFilterOptions` have no limit, and
`boardCount` counts every eagle that matches.

There is no limit on the number of subscriptions on a socket, on the number of watched eagles, or on the
number of ids in one `eaglesByIds` call, other than the size of the request.

### 7.5 Validation in two steps

1. **GraphQL checks the shape** against `schema.graphql`: required fields, enum values, and no unknown fields.
2. **Zod checks and converts the value.** A resolver calls `parseGraphQLInput` with a schema. A failure is a
   GraphQL error with the code `BAD_USER_INPUT` and a message that names the path of each problem.

The zod schemas are in `packages/models` (see `05-query-models-and-normalization.md`). `graphql-input.schemas.ts` builds the API's
input schemas from them and adds what only the API needs:

- A missing `filters` becomes an empty object, and a missing `sort` becomes `EAGLE_ID` ascending
  (`DEFAULT_SORT`). After parsing, a `BoardQuery` always has both.
- `eagleCodeSearchInputSchema` turns a search input into a board count query (see 7.8).

So a resolver's input type is the schema's **input** type (`graphql-input.types.ts`), and what it passes on is
the schema's **output** type, such as `BoardQuery` of `packages/models`. Nothing below these resolvers sees a
value that zod did not check. The operations without a zod schema are the exception:

`bankEagleIds`, `eaglesByIds`, `eaglePlanningNames`, `entityVersionChanges` and
`updateEntityVersionSubscriptions` have no zod schema. Their arguments are checked by GraphQL only: the
GraphQL schema already says all there is to check. The resolver of `bankEagleIds` takes `characterType` out
of its input by destructuring and passes the six id lists on.

### 7.6 How a subscription resolver works

A subscription resolver returns an async iterator. `graphql-ws` calls `next()` for each message and `return()`
when the client completes the subscription or disconnects.

`SubscriptionStream` is the base class that implements that iterator. A subclass only says what the next
update is (`getNextUpdate`) and calls `onUpdateAvailable()` when there is one. If the client is already
waiting, the update goes out at once; if not, it stays in the subclass until the client asks. There are two
subclasses: `QueryUpdatesStream` (one pending result, see 5.4) and `EntityVersionUpdatesStream` (pending
versions by id, see 6.6).

`subscribeToQueryUpdates` connects a stream to a shared query: it creates the stream, subscribes it to the
registry, and makes closing the stream remove the listener. That is the whole body of the board, count,
filter-options and search resolvers, after validation.

The `boardId` of `board` and `boardCount` is not part of the query. The resolver puts it into every event, so
a client with several boards on one socket knows which board a result is for. Two boards with different ids
and equal queries share one shared query.

### 7.7 Errors

An error that reaches a client is one of two kinds:

- **A `GraphQLError`.** It is sent as it is. The service throws some on purpose, such as `BAD_USER_INPUT`, and
  GraphQL itself makes the others, for example for an unknown field or a missing required argument.
- **Anything else**: a database error, a bug. Its message is replaced by `Request failed` with the code
  `INTERNAL_SERVER_ERROR`, so no internal detail leaves the service.

`graphql-errors.utils.ts` holds the rule once (`isInternalGraphQLError`) and applies it on both transports:
`formatGraphQLError` for HTTP, and `formatWebSocketResult`, which applies the same function to each error of a
result, for the WebSocket. Stack traces are never
included.

A failing shared query does not produce an error for the client. It is retried (5.2) and the client keeps its
last result.

### 7.8 The queries that are not live

| Operation | What it does |
|---|---|
| `bankEagleIds` | The ids of the eagles of a selection, read once from `board.eagle_row`. It uses the same selection conditions and preset expansion as a board (`buildEagleSelectionConditions`). With no selected ids it returns an empty list without a database call. |
| `eaglePlanningNames` | The wolf, hawk and campaign names linked to one eagle, read from the source tables. |
| `eaglesByIds` | The data and version of the given eagles, read from the source tables. Missing eagles are left out. An empty list returns an empty list without a database call. |

Each runs in one read-only transaction through `DatabaseQueryFetcher`.

`searchEagleIds` looks like a lookup but is a subscription, and underneath it is a board query. Its input
schema turns `{ eagleIds, text }` into a count query with `selection.eagleIds` and the filter `mooseCodes`.
`SharedQueryRegistry.subscribeToEagleSearch` then runs it as a shared query of its own kind. It therefore gets
the board's SQL conditions, sharing and live updates with no code of its own beyond its SQL statement.

The text passes through `convertToHebrewKeyboard` before matching. In this repository that function returns the
text unchanged.

### 7.9 Health endpoints

| Endpoint | Answers |
|---|---|
| `GET /liveness` | Always 200. |
| `GET /readiness` | 200 while change polling works: the last poll succeeded and the service is not shutting down. Otherwise 503. |

The answer is the same state the metric `eagles_bff_database_change_polling_available` shows
(`getIsChangePollingAvailable`). It turns 503 on the first failed poll and 200 again on the next success.

- **Between start and the first successful poll** the answer is 503.
- **A database with no `board` schema** fails every poll, so the answer stays 503.
- **While polling is down** no shared query fetches (3.4), so a subscription to a query that is not running
  yet gets no result. A subscriber that joins a query which already has a result still gets it at once
  (5.1); it is the last one fetched before polling failed.
- **After 10 seconds of failed polls** the sockets are closed and no such query is left (3.4).

### 7.10 Shutdown

Shutdown runs in two NestJS phases:

1. **Module destroy.** `EaglesLifecycle.onModuleDestroy` fires the shutdown signal: running database reads
   are cancelled (5.5) and the polling loop ends. In the same phase the GraphQL module stops its server,
   which ends the WebSocket connections. The order of the two is NestJS's order between modules.
2. **Application shutdown.** `EaglesLifecycle.onApplicationShutdown` waits for the polling loop and the
   version fetcher to finish and closes every open entity stream. Then `DatabaseModule` closes the two
   pools.

## 8. How the code is divided

| Folder | Responsibility | Depends on |
|---|---|---|
| `src/api/graphql` | The GraphQL schema, resolvers, input validation, and the streams that feed subscriptions. Resolvers hold no logic (7.6 and 7.8). | `board/shared-queries`, `board/query`, `eagles`, `eagle-selection`, `database`, `common` |
| `src/api/http` | Liveness, readiness and metrics endpoints. | `database/change-log`, `common` |
| `src/board/shared-queries` | Running queries, their sharing, and matching changes to them. | `board/query`, `board/query-dependencies`, `database/change-log`, `eagle-selection`, `common` |
| `src/board/query-dependencies` | Which columns and keys a query depends on, and whether a change affects it. Pure functions. | `eagle-board-row`, `eagle-selection`, `database/change-log` |
| `src/board/query` | Runs a board, count, filter-options or search query and shapes the rows into the result tree. | `board/sql`, `eagle-selection`, `database`, `config` |
| `src/board/sql` | Builds the SQL text and its parameters. Pure functions, no database access. | `eagle-board-row`, `eagle-selection`, `board/query-dependencies`, `board/query`, `database` (the parameter binder) |
| `src/eagle-selection` | A selection as SQL conditions and as dependency keys; preset expansion. | `eagle-board-row`, `database` |
| `src/eagle-board-row` | The column names of `board.eagle_row`, in one place. | nothing |
| `src/eagles` | The entity stream, fetch by ids, and the lookup queries. | `eagle-selection`, `database`, `common` |
| `src/database` | Pools, read-only transactions, and the change log reader. | `config`, `common` |
| `src/app` | The NestJS modules and `EaglesLifecycle`, which starts and stops everything. | everything |
| `src/config` | Environment validation. | nothing |
| `src/common` | Logging, metrics and shutdown helpers. | nothing |

Three rules shape this division:

- **SQL is built apart from where it is run.** `board/sql` returns text and parameters; `board/query` runs
  them. The SQL can be tested without a database.
- **Decisions are pure functions.** Whether a change affects a query (`query-dependencies.utils.ts`) takes two
  values and returns a boolean. The classes around it only hold state and call it.
- **The main direction is** `api` → `board/shared-queries` → `board/query` → `board/sql` → `database`. The
  board code knows nothing about GraphQL.

Two exceptions to that direction:

- `board/sql` and `board/query` import from each other.
- `eagles/entities/entity-version-subscriptions.ts` throws a `GraphQLError`, so the entity stream is not free
  of GraphQL.

## 9. What the design costs

- **A change is seen up to 250 ms late**, plus the time to run the query again.
- **Every poll is two small statements**, also when nothing changed.
- **A fetch runs the whole query again**, however small the change.
- **All state is in memory, in one pod.** Two pods each poll and each run their own copy of the same query.
- **The match is careful, not exact.** It never misses a query a change affects, but it can run a query whose
  result turns out equal. The comparison in 5.2 keeps that from reaching the client.

## 10. Changing this code

- **A new filter:** add it to `BoardFilters` in `packages/models`; the compiler then requires its columns in
  `FILTER_FIELDS`. Its SQL condition in `board/sql/board-filters.sql.ts` is not required by the compiler, and a
  filter without one would filter nothing. `npm run typecheck` catches it: `check:api-lists` fails when a
  filter is missing from any place it must be listed, its SQL condition included. The skill
  `add-board-filter` gives the places in order.
- **A new group or sort option:** the compiler requires its columns in `GROUP_FIELDS` or `SORT_FIELDS`. It does
  not require the value in the enum of `schema.graphql`, without which the API refuses the option;
  `check:api-lists` finds that. The web app needs a label for it. The skill `add-group-or-sort-option` gives
  every step.
- **A new operation, live or not:** the skill `add-graphql-operation`. For a new kind of shared query, add it to
  `BOARD_QUERY_KIND`; the compiler then requires its map in `SharedQueryRegistry`. Give it a `subscribeTo…`
  method that states its dependencies, its dependency keys and its fetch.
- **A new value in the eagle details:** the skill `add-eagle-detail-field`.
- **A new column in the flat row:** the skill `add-flat-row-column`. Five places must agree: the table,
  `board.changed_fields`, `board.write_eagle_rows`, the trigger function of the source table, and
  `EAGLE_BOARD_ROW_COLUMN` here. Without `board.changed_fields`, a change to the column is never written or
  reported.
- **Do not make a change carry data to a client.** The design depends on a change only marking a query out of
  date.
