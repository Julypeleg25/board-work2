# Client-side boards: what was built, test results and conclusions

December 2026. Local lab results on one laptop; treat the numbers as a comparison between variants, not as
production capacity. This is a prototype: the Angular client is not integrated, and the client stores are Node
prototypes.

## What this branch changes

The pod keeps a board's selection and filters and nothing per member. The client keeps the rows of the eagles its
boards need and builds the boards itself (grouping, sort, counts, paging).

- **`boardRows` subscription.** A snapshot of every member's row (27 columns, about 370 bytes) in chunks of 2,000 in
  the board's eagle order, then `changes` messages: the changed eagles that are members now, and the ids of those
  that are not. The JSON is built by Postgres and passed through unparsed.
- **`BoardRowSync`**, one per pod per selection and filters (grouping and sort do not matter): coalesces changed
  eagle ids and asks the read database which are members now. A renamed selected wolf or hawk sends the labels
  again. A preset change, missed changes or more than 20,000 changed eagles make every subscriber read a new
  snapshot.
- **Row versions.** Every row carries how recent it is (`asOf` / `rowAsOf`), so a client that keeps one copy of a row
  for all its boards never replaces it with an older one from another board's stream.
- **Two client stores** behind the same messages (`loadtest/tools/client-boards/`): PGlite (shared `eagle_row`
  table, `board_member`, a local copy of the board statement; runs in a worker thread) and plain memory (the
  incremental board state from the `incremental-board-maintenance` branch, per board).

## Correctness

`loadtest/tools/client-boards/convergence.mjs`: 40 boards (869,517 members, 184,225 distinct eagles) held by both
stores under five times the write rate plus a 5% bulk sync, then compared with the full board statement on the read
database. Both stores: 0 mismatches, 9,121 change messages, no new snapshots. Unit tests:
`packages/service/test/board-rows.spec.ts` (8).

## Client store cost (Node, 40 boards)

| Measure (ms, median / p95) | PGlite | In memory |
|---|---|---|
| Apply a snapshot chunk of 2,000 rows | 145 / 166 | 4.8 / 6.1 |
| Apply a change message | 1.0 / 8.6 | 0.09 / 1.3 |
| Build the board again after a change (500 rows shown) | 43 / 152 | 0.01 / 1.9 |
| Build a full board | 92 / 227 | 0.9 / 11 |

PGlite: 247 MB of tables for the 40 boards, 5.1 MB gzipped to download, about 0.6 s to start. Loading the 40 boards
took 68 s in both cases, bounded by the snapshot stream, not the store.

## Load tests

Same lab as the earlier reports (216,800 eagles, primary and one standby, four pods of 1536 MiB, 180 s per run,
coalescing-queue write path). The k6 client receives and counts the rows; it does not run a store.

### 50 users (500 boards), normal write rate

| Measure | Coalescing queue | Queue + incremental boards | Client-side boards |
|---|---|---|---|
| Change-to-board, median / p95 (ms) | 1,346 / 2,825 | 245 / 599 | 244 / 456 |
| Latency probes missed | 64 of 84 | 0 | 0 |
| First paint, median / p95 (ms) | 3,112 / 21,521 | 2,934 / 17,565 | 8,701 / 24,862 |
| Traffic in 180 s (MB) | 1,684 | 11 | 3,653 snapshots + 466 changes |
| Pod CPU, mean per pod (%) | 8.3 | 24.8 | 9.7 |
| Pod memory, peak (MiB) | 481 | 1,044 | 251 |

Ten times the write rate: change-to-board 1,386 / 2,703 ms (incremental boards 1,252 / 2,672), pod CPU 16.8%
(40.2%), 3,823 MB of changes. Bulk sync: 248 / 467 ms, no probes missed.

### 200 users (2,000 boards), normal write rate

| Measure | Full query per change | Incremental boards | Client-side boards |
|---|---|---|---|
| Boards painted of 2,000 | 1,694 | 1,711, then pods killed for memory | 2,000 |
| Pod memory, peak (MiB) | 908 | 1,532 (the limit) | 785 |
| Pod CPU, mean per pod (%) | 7 | 72 | 20 |
| First paint, median / p95 (s) | 25 / 57 | - | 55 / 117 |
| Traffic in 180 s (MB) | - | - | 15,049 snapshots + 1,717 changes |

## Conclusions

1. **It removes the pod memory limit** that stopped incremental boards at 200 users, with the same change latency
   at 50 users and less than half the pod CPU.
2. **Opening a board becomes the cost.** Every board open transfers every member (about 7.3 MB per board, 73 MB for
   a user's ten boards), and first paint is about three times slower than today at 50 users and twice at 200. The
   first chunk waits for the snapshot query, which sorts and serialises the whole board.
3. **A plain in-memory store is enough.** PGlite gives the same boards 10 to 100 times slower, with a 5 MB download
   and a worker thread. Its one advantage is SQL for ad-hoc paging, which the in-memory state also does.
4. **Change traffic is higher than deltas** (466 MB against 11 MB at 50 users): a changed eagle's full row goes to
   every board listing it, where a delta sends only what moved on screen.

## Known limits

- First paint was not optimised: sending the first page from the existing board query before the snapshot would
  restore today's first paint, at the price of two reads per open.
- Rows are sent once per board; a user's overlapping boards receive the same eagle several times.
- Text is ordered by code point in both stores (PGlite's collation is C); the server uses `en_US.utf8`.
- Row versions are WAL positions compared as numbers; a failover to a new WAL history is not handled.
- One 180 s run per cell. At 200 users only 14 of 74 latency probes were answered, most of the run being spent
  loading snapshots.
