# 007. The entity stream sends versions, and the watched ids come by a mutation

**Status:** in force.
**Applies to:** `entityVersionChanges`, `updateEntityVersionSubscriptions` and `eaglesByIds` in the service's
`schema.graphql`; `packages/service/src/eagles/entities/` (`EntityVersionSubscriptions`, `EntityVersionFetcher`,
`EAGLE_ENTITY_DATA_SQL`); `packages/client/src/eagle-views/`.

## The decision

A board result holds eagle ids only. The data of an eagle, what a card shows, is fetched with `eaglesByIds`. The
entity stream tells a client when to fetch it again.

A client opens `entityVersionChanges` once on its WebSocket. The stream starts with nothing to watch. The
client says what to watch with the mutation `updateEntityVersionSubscriptions` **on the same socket**, as often
as it likes, with a list to watch and a list to stop watching.

The stream sends pairs of an eagle id and a **version**: an md5 of the eagle's data as JSON, computed in the
database. A missing eagle has the version `null`. The stream never sends the data.

With each id to watch, the client can send the version it already has. The service then looks up the current
version, and sends it only if it differs. After that it sends a version each time it differs from the last one
the client is known to have.

**What the client does with a new version:** it marks the data it holds of that eagle as old and fetches it again
with `eaglesByIds`, if it still needs it. For `null` it removes the data and shows the eagle as missing.

## Why versions, and not the data

**One eagle's data is large, and a client can watch more eagles than it shows.** With versions, the client
fetches data only for an eagle whose version changed and that it still shows.

**The version and the data come from the same SQL** (`EAGLE_ENTITY_DATA_SQL`), so the version changes
exactly when what `eaglesByIds` returns for that eagle changes. `eaglesByIds` returns the version together with
the data, so the client always knows which version it holds.

**No change is lost between the fetch and the watch.** The client fetches first and then watches with the version
it got. If the eagle changed in between, the versions differ and the service sends the new one.

## Why a mutation, and not ids given when the stream is opened

**What a client watches changes all the time,** as the user scrolls or opens and closes boards. With the
mutation, each change is one small message on the open socket, and the service adds and removes a few ids.
With the ids given when the stream is opened, each change would close and reopen the stream and rebuild the
socket's whole watch list.

## The price

- A change the user does see takes two steps: the version message, then the fetch.
- The mutation only works on a socket that has an open stream. On any other, and over HTTP, it is refused with
  the error code `ENTITY_VERSION_CHANGES_STREAM_REQUIRED`.
- The service assumes one stream for each socket. A second stream on the same socket closes the first and
  starts with an empty watch list.
- The watch list lives and ends with the stream. After a reconnect the client opens the stream and sends its
  list again. The client in `packages/client` also treats all the data it holds as old and fetches again what it
  needs.
- The service computes a version again only when the change log reports the eagle. A change to `updatedAt` alone
  is not reported ([decision 011](011-eagle-details-stay-in-the-source-tables.md)).

## What breaks if you change it

- **Sending the data in the stream:** every change of a watched eagle sends its whole data to every socket
  that watches it, shown or not.
- **Computing the version from other SQL than `eaglesByIds` uses:** a version can change with no change in
  the data, or the data can change with the version left as it was. In the second case the client never
  fetches.
- **Returning a new value from `eaglesByIds` that no trigger compares:** a change to it is not reported, so no
  version is computed and the client keeps the old value with no error. The skill `add-eagle-detail-field` gives
  every place.
- **Taking the ids when the stream is opened:** every scroll reopens the stream.
- **Sending the mutation over HTTP or on another socket:** the socket object is the key under which the service
  keeps what a client watches. A request with no socket has nothing to change. Another socket can also belong to
  another pod, which knows nothing of the stream.
- **Watching without a version:** it works, but the service then always sends the current version once, and a
  client that already holds the data gets a message it did not need.

More: `docs/04-api-service-shared-live-queries.md` section 6.
