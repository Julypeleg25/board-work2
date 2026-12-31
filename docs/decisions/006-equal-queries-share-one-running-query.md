# 006. Equal queries share one running query, and the whole result is sent

**Status:** in force.
**Applies to:** `packages/service/src/board/shared-queries/` (`SharedQueryRegistry`, `SharedQuery`),
`QueryUpdatesStream` in `packages/service/src/api/graphql/subscriptions/`, and the normal form in
`packages/utils`.

## The decision

A subscription does not run its own SQL. Its query is brought to a normal form, a key is computed from that
form, and the subscription joins the one `SharedQuery` under that key. Every client that asked the same
question gets the same result from the same fetch. When the last client leaves, the shared query ends.

Four operations work this way: `board`, `boardCount`, `boardFilterOptions` and `searchEagleIds`. Each has its own
set of running queries, so a board never shares with a count.

The key is a sha256 of the normal form, written as JSON with sorted keys (`getQueryKey`):

- **In the key:** everything in the query. For a board that is `characterType`, `selection`, `filters`, `groupBy`
  and `sort`. No SQL reads `characterType`, but two boards that differ only in it do not share.
- **Not in the key:** `boardId`. It is not part of the query. The resolver adds it to each message, so two boards
  with different ids and equal queries share.

Each message to a client is the complete result. A new result is compared with the last one, and an equal
one is not sent.

## Why

**Many clients ask the same question.** Running the same SQL once for each of them, and again for each of
them after every change, is waste. With sharing, the cost of a board follows the number of different
questions, not the number of clients.

**A client that joins a query that already has a result gets that result at once,** with no SQL.

**The normal form decides what "the same question" is.** Two clients can describe one board differently:
ids in another order, an id twice, an empty list where the other sent nothing. Without the normal form they
would be two queries.

**A complete result needs no logic on the client.** The client replaces what it shows. A client that missed
a message is correct again at the next one, which is what lets the service drop an older result for a slow
client and send only the newest.

## Why not send only the difference

Sending the difference between two results would make the messages smaller. It was rejected for what it asks in
return:

- **The client needs logic to apply changes** to the result it holds.
- **A missed message leaves the client wrong** until it fetches everything again. So the service could no longer
  drop an older result for a slow client. It would have to keep every message until the client took it.

## The price

- A fetch runs the whole query again, and the whole result is sent, however small the change.
- All state is in memory, in one pod. Two pods each run their own copy of the same query.
- The match of a change to the queries it affects is careful, not exact: a query can run again and give an
  equal result. The comparison keeps that from reaching the client.

## What breaks if you change it

- **A field that is left out of the normal form:** two queries that differ only in it share one result, and
  one of the two clients is shown the other's board. For a new field in the filters or the selection the
  compiler prevents this: their normalizers end with `satisfies Record<keyof ..., unknown>`. A new field
  beside them, on the query itself, has no such guard when it is optional. Add it to `normalizeBoardQuery`,
  `normalizeBoardCountQuery` or `normalizeEagleSelectionQuery` by hand.
- **SQL built from anything but the normal form:** the key and the SQL are then computed from different
  values, and one key can stand for two different statements.
- **Removing the comparison before sending:** every fetch reaches every client as a message, also when nothing
  they show has changed.
- **Running two fetches of one query at the same time:** an older result can arrive after a newer one and be
  sent last. A change that arrives during a fetch therefore only causes one more fetch after it.
- **Cancelling a running fetch when a change arrives:** if changes arrive faster than the query finishes, no
  fetch ever ends, and the client gets nothing until the changes stop.

More: `docs/04-api-service-shared-live-queries.md` section 5, and
`docs/05-query-models-and-normalization.md` section 3.
