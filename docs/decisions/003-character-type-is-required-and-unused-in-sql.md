# 003. `characterType` is required on seven operations, and no SQL reads it

**Status:** in force. Decided 2026-12-28.
**Applies to:** `packages/service/src/api/graphql/schema.graphql`, `packages/models/src/character-type`.

## The decision

`characterType` is a required input on seven operations:

| Operation | Where it sits |
|---|---|
| `board` | inside the query input |
| `boardCount` | inside the query input |
| `boardFilterOptions` | inside the query input |
| `bankEagleIds` | inside the input |
| `eaglesByIds` | a separate argument beside `ids` |
| `entityVersionChanges` | an argument of the stream, fixed for the life of the stream |
| `searchEagleIds` | inside the input |

`eaglePlanningNames` takes only an eagle id.

Its values are `OPERATIONAL`, `FLYING_DRILL`, `NOT_FLYING`, `EMPLOYMENT` and `TRAINING`.

The service validates the value, and on the board operations it is part of the shared-query key. **No SQL
reads it and it selects no database.** Two boards that differ only in `characterType` run as two shared
queries with the same SQL and the same result.

## Why

**It is the original service's field.** The original takes `characterType` on each of these operations, so the
real client sends it. A service that did not accept it would reject the real client's requests.

**The original does not read it in SQL either.** The original was followed from each resolver down to its
repository: the value ends in the normalized request or in the subscription's context, and on no path does it
choose a column, a table, a schema or a database. So the SQL here is not missing a condition.

**It is required, with no default.** The owner's instruction is never to default it. It is required because
the original requires it; no other reason is on record.

**It may be removed in the actual repo (owner, 2026-12-29).** It is kept here only to match the original. The
owner expects to remove it there unless it turns out to be really required, and so far it does not seem to
be. Until then: do not use it, do not default it, and do not build anything that depends on it.

## What was not chosen

- **Leaving the field out because nothing uses it.** The real client sends it; the API must match.
- **Deriving it from the reality, or the reality from it.** The API service has one database address and no
  notion of a reality. An old mapper in the original gives three of the five values by position and has no
  reverse. It is not used here.
- **Adding a SQL condition on it.** There is no column to compare it with, and the original has none.
- **Leaving it out of the shared-query key,** so that boards differing only in `characterType` share one
  query. It was raised for the earlier field in the same position, and the owner left the key as it is.

## Where this service differs from the original, on purpose

| Operation | Original | Here |
|---|---|---|
| `eaglesByIds` | `characterType` and the ids sit in one request object | Two separate arguments |
| `entityVersionChanges` | The id list is given when the subscription is opened; there is no mutation | The stream is opened with `characterType` only; `updateEntityVersionSubscriptions` adds and removes ids |
| Board, count, filter options | One operation returns all three; there is no nested `selection` | Three operations, each with a `selection` |

## Not verified

Whether something outside the inspected original code, such as an authorization layer or a header reader, uses
`characterType`.

## What you must do because of this

- **A new operation that the real client calls with `characterType`** takes it as a required input. Do not
  give it a default.
- **Do not add a `WHERE` on it or route by it** without first finding where the original does so.
- **To fill in the actual repo:** confirm the enum values and the position of the field on each operation
  against the real schema.
