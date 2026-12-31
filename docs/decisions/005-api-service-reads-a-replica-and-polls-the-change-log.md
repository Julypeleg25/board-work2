# 005. The API service reads a replica and polls the change log

**Status:** in force.
**Applies to:** `packages/service/src/database/`, above all `change-log/` (`DatabaseChangeMonitor`,
`fetchChangeLog`), and the table `board.change_log`.

## The decision

The API service connects to a read replica only, and never writes. It finds out what changed by reading
`board.change_log` again and again. Each poll starts 250 ms (`POLL_INTERVAL_MS`) after the previous one ended.
It does not use PostgreSQL's `LISTEN`.

A poll asks for the rows of **transactions**, not for the rows after the last one it saw. It reads every row
written by a transaction at or after the oldest one that was open at the previous poll, and drops the rows it
already handed out.

While polling fails, the service fetches nothing for its live queries and its entity stream. Once 10 seconds
(`POLLING_OUTAGE_DELAY_MS`) have passed since the last successful poll, each failed poll closes every client
socket with code 1013, "try again later", and marks everything the service holds as out of date.

## Why a replica

**Reads stay off the primary.** The primary is where the replicator writes and where the triggers run
inside the writers' transactions. With every open board read from a replica, reads cannot slow the writers
down. This is a choice; the infrastructure does not force it.

**The service cannot change data.** A replica refuses writes, and the service also runs its reads in read-only
transactions. So nothing it does, and no request a client sends, can write to the database.

## Why polling, and not `LISTEN`

**`LISTEN` does not work on a replica.** Notifications are not carried over replication. A table is. A row in
`board.change_log` reaches the replica together with the data it describes and in the same order, so the
service hears about a change only once the changed data is there to read.

**`LISTEN` on the primary, with the data read from the replica, loses changes.** A notification can arrive before
the change reaches the replica. The query then runs again and reads the old data, and the board stays old until
something else changes it.

**The log row is written in the transaction that makes the change it describes.** A row that the service can see
therefore means a committed change, and a change that was rolled back leaves no row.

## Why by transaction, and not by the last row seen

A log row gets its `sequence` when it is inserted, but it becomes visible only when its transaction commits. A
transaction that inserted early and commits late adds rows **below** the highest `sequence` already read. A
service that asks only for higher ones never reads them, and the boards they affect stay old with no error.

## Why the clients are sent away when polling stays down

A pod that cannot poll keeps showing results that no longer change, and nothing tells its clients. A closed
socket is something a client can act on: the `graphql-ws` client reconnects after code 1013. `/readiness`
answers 503 from the first failed poll, so the client can reach another pod, where there is one.

A failure shorter than 10 seconds closes nothing. The service keeps its place in the log, and the first
successful poll delivers everything that was missed.

## The price

- A change is seen up to 250 ms late, plus replication lag, plus the time to run the query again.
- Every poll is two small statements in one transaction, also when nothing changed.
- Each pod polls on its own.
- While one transaction on the primary stays open, every poll reads again all log rows since it began. The read
  grows until that transaction ends.
- The log rows must be kept longer than a pod can need them. `docs/08-change-impact-reference.md` 2.1 says what
  the retention must cover.

## What breaks if you change it

- **Pointing the service at the primary:** the reads of every board compete with the replicator's writes
  and with the syncs inside them.
- **A longer poll interval** adds that time to every change. **A shorter one** adds statements on the
  replica for every pod.
- **Reading the log by `sequence`:** the changes of a transaction that commits late are skipped, with no error.
- **Sharing one connection pool between the poll and the board queries:** a burst of slow board queries delays
  the poll, and with it every change. The poll has a pool of its own with one connection
  (`DATABASE_CHANGE_MONITOR_POOL`).
- **Fetching while polling is down:** the result is shown as live, but a change that follows it is not noticed.
- **Not closing the sockets after a long failure:** clients stay on old results with nothing telling them.
- **Not marking everything out of date after a long failure:** a change whose log row was deleted
  meanwhile is not shown until something else changes the same board or eagle.
- **Writing from the API service,** for instance to mark what a pod has read: it needs the primary, and
  ends both reasons for the replica.

More: `docs/04-api-service-shared-live-queries.md` section 3, and `docs/02-flat-table-sync-and-triggers.md`
section 6 for the columns of the log.
