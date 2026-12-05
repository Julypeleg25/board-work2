# Herd board: three architectures, how they work and how they tested

Written for an independent review. December 2026. All numbers are from one local lab on one laptop (8 cores,
16 GB for Docker), one 180 s run per cell: use them to compare the variants, not as production capacity.

## 1. The system and the problem

- Source tables (`herd.*`) are written by other systems. A flat read model, `board.eagle_row` (one row per eagle,
  about 50 columns), is derived from them and is the only table board queries read.
- Every refresh of a flat row writes an event to a change log. Service pods poll the log, find the open boards the
  change can affect (by dependency keys), and update them.
- A board is a query over the flat table: a selection (foxes, owls, boars, presets, wolves, hawks...), filters, up
  to several grouping levels and one sort. Boards hold 5,000 to 60,000 eagles (21,300 on average in the lab). The
  client is sent at most 10,000 eagle ids per board, with group counts and the exact total.
- Clients (Angular) subscribe over GraphQL WebSocket. A user keeps about 10 boards open.
- Board reads go to a streaming standby, at a WAL position that includes the change being shown.

**Baseline behaviour ("full query per change"):** each change that can affect an open board re-runs the complete
board statement on the standby and sends the whole result to every subscriber again. Pods share one query per
distinct board per pod.

**The problem:** at 50 users the standby is saturated by these re-queries. Changes reach boards late or not at
all within the probe window, and update traffic is over 1.5 GB in three minutes.

## 2. The three architectures

### A. Coalescing sync queue (write path only)

Branch [`coalescing-sync-queue`](https://github.com/Julypeleg25/board-work2/tree/coalescing-sync-queue), commit [52d156c](https://github.com/Julypeleg25/board-work2/commit/52d156c).
Report: [coalescing-sync-queue/README.md](https://github.com/Julypeleg25/board-work2/blob/coalescing-sync-queue/loadtest/reports/coalescing-sync-queue/README.md).

Changes how `board.eagle_row` is kept up to date. The read path is the baseline.

- A source write no longer refreshes flat rows inside its own transaction. Its triggers only upsert the affected
  eagle ids into `board.eagle_sync_queue`: at most one row per eagle, with a `revision` from a sequence.
- Service pods poll the queue every 200 ms. A worker claims eagles with `pg_try_advisory_xact_lock`, reads the
  revisions after the locks are held, recomputes the flat rows, writes the change-log events, and deletes a queue
  row only if its revision is unchanged. A change that commits during a refresh therefore stays queued.
- Refreshed rows, change-log rows and the removal of served requests commit together.
- A failing eagle is retried alone with a backoff (5 s doubling to 5 minutes).

What it is for: shorter and more predictable source writes, and many changes to one eagle collapsing into one
refresh. It does nothing for the read side.

Two other write-path variants were measured against it and are not part of this comparison: the earlier inline
triggers (refresh inside the source write) and an aggregator (no triggers, separate polling services; branch
[`aggregator-services`](https://github.com/Julypeleg25/board-work2/tree/aggregator-services), commit d8bdc6e). Source-write p95 at normal rate: inline 17.0 ms, aggregator 7.6 ms, queue
9.4 ms. All three share the same read path and hit the same read limit.

### B. Queue + incremental boards with deltas (pod keeps the board)

Branch [`incremental-board-maintenance`](https://github.com/Julypeleg25/board-work2/tree/incremental-board-maintenance), commits
[57231da](https://github.com/Julypeleg25/board-work2/commit/57231da) and [8b40a6d](https://github.com/Julypeleg25/board-work2/commit/8b40a6d). Report:
[incremental-boards/README.md](https://github.com/Julypeleg25/board-work2/blob/incremental-board-maintenance/loadtest/reports/incremental-boards/README.md). Tested on top of write path A.

- **State in the pod** ([`packages/service/src/board/incremental/`](https://github.com/Julypeleg25/board-work2/tree/incremental-board-maintenance/packages/service/src/board/incremental)): each shared board keeps every member in pod
  memory, including members beyond the 10,000 display limit, with its group path and its place in the sort order.
- **Reads:** the first fetch reads all members. Later fetches ask the standby only about the eagles that changed:
  which of them match now, with their group keys and sort value, using the board statement's own conditions and
  expressions. The answer is applied to the state. Changes are coalesced per eagle while they wait.
- **Fallback to a full read:** preset or label change, missed changes, new dependency keys, a different preset
  expansion, or more than 2,000 changed eagles in one fetch.
- **Transport:** a new `boardUpdates` subscription sends one snapshot and then versioned deltas, computed per
  subscription against the result that subscription was sent last. The old `board` subscription is unchanged.
- **Switches:** `HERD_INCREMENTAL_BOARDS=0` restores the baseline; `HERD_INCREMENTAL_BOARD_SHADOW=1` also runs the
  full statement in every fetch and counts differences.
- Cost per member after compaction: 118 bytes of live heap (86 state + 33 for the result served).

### C. Queue + client-side boards (client keeps the rows)

Branch [`client-side-boards`](https://github.com/Julypeleg25/board-work2/tree/client-side-boards), commit [cb50edf](https://github.com/Julypeleg25/board-work2/commit/cb50edf), based on 8b40a6d.
Report: [client-side-boards/README.md](https://github.com/Julypeleg25/board-work2/blob/client-side-boards/loadtest/reports/client-side-boards/README.md).
Tested on top of write path A.

- **Pod keeps nothing per member.** It holds each board's selection and filters only.
- **`boardRows` subscription:** a snapshot of every member's row (27 columns: the eagle id and everything a sort
  or grouping reads; about 370 bytes raw, 95 gzipped) in chunks of 2,000 rows in the board's eagle order, then
  `changes` messages with the changed eagles that are members now (`rows`) and those that are not (`removedIds`).
  The JSON is built by Postgres and passed through the pod unparsed.
- **`BoardRowSync`** ([`packages/service/src/board/row-sync/`](https://github.com/Julypeleg25/board-work2/tree/client-side-boards/packages/service/src/board/row-sync)), one per pod per {selection, filters}; grouping and
  sort do not identify it. It coalesces changed eagle ids and asks the standby which are members now. A renamed
  selected wolf or hawk sends the labels again. A preset change, missed changes, new dependency keys or more than
  20,000 changed eagles ask every subscriber to read a new snapshot.
- **`BoardRowsStream`** per subscription: merges waiting changes per eagle for a slow reader; changes read while a
  snapshot is being read are applied only if the snapshot lacks them (compared by WAL position).
- **Row versions:** every row carries how recent it is (the WAL position of the read that produced it), so a
  client holding one copy of a row for all its boards never replaces it with an older copy from another board's
  stream.
- **Client stores** ([`loadtest/tools/client-boards/`](https://github.com/Julypeleg25/board-work2/tree/client-side-boards/loadtest/tools/client-boards), Node prototypes, not in the Angular client):
  - PGlite (Postgres 18 compiled to WebAssembly): tables `eagle_row` (shared by all boards), `board_member`,
    `board_label`, and a local copy of the board statement. Must run in a worker thread.
  - In memory: the incremental board state from B, one per board, fed from the rows.
  The client groups, sorts, counts and pages locally.

## 3. Correctness evidence

| Variant | Check | Result |
|---|---|---|
| A | Flat table against an independent oracle query after each campaign | 0 missing, extra or different rows |
| A | 14 integration tests of the queue's concurrency cases | pass |
| B | In-memory state against the full statement, fixture (every grouping and sort) and 80 lab boards (1.26 million members) | equal |
| B | 80 boards held by a delta-applying client under 5x writes plus a 5% bulk sync, two runs (2,285 and 1,568 deltas) | 0 mismatches |
| B | Shadow check during a 10-user run | 9 of 654 same-snapshot comparisons differed briefly (see limits) |
| C | 40 boards (869,517 members) in both client stores under 5x writes plus a 5% bulk sync, compared with the full statement | 0 mismatches in both stores, 9,121 change messages, no new snapshots |
| C | 8 unit tests of the row stream | pass |

The wider service unit suite was already failing on `main` before any of this work (imports of modules that no
longer exist) and was not repaired.

## 4. Test setup

About 216,800 eagles. Postgres 14 primary plus one streaming standby. Four service pods, 1536 MiB each, no CPU
cap, behind nginx. k6 clients: each user opens 10 boards (5 in the 10-user scenario). A replicator writes to the
source tables: about 7 transactions per second across 22 streams at the normal rate. Scenarios: 10 users normal;
50 users normal, ten times the write rate, and a bulk sync of 10% of the eagles plus a 2,087-prey wolf burst;
200 users normal. "Change-to-board" is measured by probes: a marked source write timed until it appears on a
board; a probe that does not appear within its window is "missed".

The k6 client for C receives and counts rows but does not run a client store.

## 5. Results

### 50 users, normal write rate

| Measure | A. Coalescing queue | B. Queue + incremental boards | C. Client-side boards |
|---|---|---|---|
| Change-to-board, median / p95 (ms) | 1,346 / 2,825 | 245 / 599 | 244 / 456 |
| Latency probes answered / missed | 20 / 64 | 55 / 0 | 52 / 0 |
| First paint, median / p95 (ms) | 3,112 / 21,521 | 2,934 / 17,565 | 8,701 / 24,862 |
| Traffic in 180 s (MB) | 1,684 | 11 | 3,653 snapshots + 466 changes |
| Pod CPU, mean per pod (%) | 8.3 | 24.8 | 9.7 |
| Pod memory, peak (MiB) | 481 | 1,044 | 251 |
| Primary CPU, mean (%) | 17.0 | 6.5 | 7.3 |

### 50 users, ten times the write rate

| Measure | A | B | C |
|---|---|---|---|
| Change-to-board, median / p95 (ms) | 2,049 / 2,754 | 1,252 / 2,672 | 1,386 / 2,703 |
| Latency probes answered / missed | 4 / 88 | 42 / 21 | 44 / 13 |
| First paint, median / p95 (ms) | 6,991 / 38,771 | 3,589 / 24,139 | 10,576 / 39,207 |
| Traffic in 180 s (MB) | 1,163 | 108 | 3,618 snapshots + 3,823 changes |
| Pod CPU, mean per pod (%) | 7.4 | 40.2 | 16.8 |

### 50 users, bulk sync of 10% plus a wolf burst

| Measure | A | B | C |
|---|---|---|---|
| Change-to-board, median / p95 (ms) | 647 / 2,848 | 227 / 399 | 248 / 467 |
| Latency probes answered / missed | 19 / 61 | 56 / 0 | 51 / 0 |
| First paint, median / p95 (ms) | 8,695 / 31,024 | 2,134 / 13,345 | 9,651 / 26,438 |
| Pod CPU, mean per pod (%) | 8.1 | 23.6 | 10.6 |

### 10 users, normal write rate

| Measure | A | B | C |
|---|---|---|---|
| Change-to-board, median / p95 (ms) | 207 / 378 | 236 / 384 | 219 / 371 |
| First paint, median / p95 (ms) | 59 / 143 | 79 / 160 | 117 / 256 |

### 200 users (2,000 boards), normal write rate

| Measure | Full query per change | B. Incremental boards | C. Client-side boards |
|---|---|---|---|
| Boards painted of 2,000 | 1,694 | 1,711, then pods killed for memory | 2,000 |
| First paint, median / p95 (s) | 25 / 57 | not measured | 55 / 117 |
| Latency probes answered / missed | 0 / 74 | not measured | 14 / 60 |
| Pod memory, peak (MiB) | 908 | 1,532 (the limit) | 785 |
| Pod CPU, mean per pod (%) | 7 | 72 | 20 |
| Traffic in 180 s (MB) | not recorded | not recorded | 15,049 snapshots + 1,717 changes |

The first two columns are one image with incremental boards switched off and on.

### C only: cost of the client store (Node, 40 boards, 184,225 distinct eagles)

| Measure (ms, median / p95) | PGlite | In memory |
|---|---|---|
| Apply a snapshot chunk of 2,000 rows | 145 / 166 | 4.8 / 6.1 |
| Apply a change message | 1.0 / 8.6 | 0.09 / 1.3 |
| Build the board again after a change (500 rows shown) | 43 / 152 | 0.01 / 1.9 |
| Build a full board | 92 / 227 | 0.9 / 11 |

PGlite: 247 MB of tables for the 40 boards, 5.1 MB gzipped to download, about 0.6 s to start. Loading the 40
boards took 68 s with either store; the snapshot stream is the limit. A user's ten boards are about 73 MB of
snapshot.

## 6. Conclusions so far

| Criterion | Best | Worst |
|---|---|---|
| Freshness (change-to-board, probes answered) | B and C, about equal | A |
| Opening a board (first paint) | B | C |
| Network traffic | B, by a factor of 100 or more | C |
| Pod memory and CPU | C | B |
| Scaling to 200 users | C (the only one that opened every board) | B (pods killed for memory) |
| Client complexity | A (no client change) | C (a row store in the browser) |

1. A alone fixes source writes, not boards: the standby stays saturated by full re-queries.
2. B gives the best user-visible result up to 50 users on every measure. Its limit is pod memory: 2,000 boards
   hold about 42.7 million members, about 1.26 GB of live state per pod. At 118 bytes per member, 200 users need
   about eight 1.5 GiB pods. An estimate of 30-40 bytes per member with integer ids in typed arrays was not built.
3. C removes the pod memory limit with the same freshness as B and less than half its pod CPU, but every board
   open transfers every member: first paint is about three times slower at 50 users, and traffic is far higher.
4. In C, PGlite adds nothing the in-memory store lacks except ad-hoc SQL, and is 10 to 100 times slower.
5. Author's recommendation: B, with the memory work or more pods, rather than C.

## 7. Known limits and open questions for the reviewer

Measurement:

- One 180 s run per cell. For B at 50 users normal, an earlier run of the same variant measured 194 / 413 ms
  change-to-board and 1,622 / 13,543 ms first paint, so run-to-run variation is of that size. The 108 MB traffic
  figure for B at ten times the rate comes from that earlier run.
- First paint p95 is far over the harness's 5 s limit in every variant at 50 users; the single standby is the
  shared bottleneck. Standby CPU was not sampled.
- Bulk-run traffic for C was not extracted. Source-write timings were captured only for the write-path comparison.
- At 200 users with C, most of the run was spent loading snapshots, so its latency figures there are weak.

Design:

- **Text ordering (B and C).** Eagle ids and text sort values are ordered by code point in the pod (B) and in both
  client stores (C; PGlite's collation is C). The server uses `en_US.utf8`. The lab data orders the same either
  way; mixed-case or accented values would not.
- **Brief mixed states (B and C).** Only eagles named by change events are read again, so a board can briefly
  combine one eagle's new state with another's old state. It converges on the next poll.
- **B:** selected wolf and hawk labels are corrected by a full read, not atomically; the shared-string table is
  bounded but not reference-counted; the Angular client does not use deltas yet.
- **C:** first paint was not optimised (sending the first page from the existing board query before the snapshot
  is untested); rows are sent once per board, so overlapping boards receive the same eagle several times; row
  versions are WAL positions compared as numbers, and a failover to a new WAL history is not handled; snapshots
  are sorted per board sort, which reduces sharing between boards with the same membership; the Angular client is
  not integrated.
- **A:** primary CPU at 50 users normal is 17% against 3% for inline triggers, cause not isolated; the worst
  single write got longer (203 ms against 86 ms), not traced; source transactions that queue the same eagles in
  opposite orders across several statements can still deadlock.

Questions worth a second opinion:

1. Is B's memory limit better solved by compaction, by more pods, or by sharding boards across pods?
2. Would C with a first-page-first open and a per-user (not per-board) row stream change the verdict?
3. Is a hybrid sensible: B for the displayed part of a board, with the client paging the rest on demand?
4. Are the brief mixed states acceptable for this product, or is a per-eagle revision contract needed?

## 8. Where everything is

| Item | Location |
|---|---|
| A code | [branch `coalescing-sync-queue`](https://github.com/Julypeleg25/board-work2/tree/coalescing-sync-queue) ([52d156c](https://github.com/Julypeleg25/board-work2/commit/52d156c)) |
| A report | [README](https://github.com/Julypeleg25/board-work2/blob/coalescing-sync-queue/loadtest/reports/coalescing-sync-queue/README.md), [native comparison](https://github.com/Julypeleg25/board-work2/blob/coalescing-sync-queue/loadtest/reports/coalescing-sync-queue/native-comparison.md), [emulated comparison](https://github.com/Julypeleg25/board-work2/blob/coalescing-sync-queue/loadtest/reports/coalescing-sync-queue/emulated-comparison.md) |
| B code | [branch `incremental-board-maintenance`](https://github.com/Julypeleg25/board-work2/tree/incremental-board-maintenance) ([8b40a6d](https://github.com/Julypeleg25/board-work2/commit/8b40a6d)) |
| B report | [reports folder](https://github.com/Julypeleg25/board-work2/tree/incremental-board-maintenance/loadtest/reports/incremental-boards), [README](https://github.com/Julypeleg25/board-work2/blob/incremental-board-maintenance/loadtest/reports/incremental-boards/README.md) |
| C code | [branch `client-side-boards`](https://github.com/Julypeleg25/board-work2/tree/client-side-boards) ([cb50edf](https://github.com/Julypeleg25/board-work2/commit/cb50edf)) |
| C report | [README](https://github.com/Julypeleg25/board-work2/blob/client-side-boards/loadtest/reports/client-side-boards/README.md) |
| C compared with B | [diff](https://github.com/Julypeleg25/board-work2/compare/incremental-board-maintenance...client-side-boards) |
| Aggregator variant and lab scripts (`loadtest/lab/`) | [branch `aggregator-services`](https://github.com/Julypeleg25/board-work2/tree/aggregator-services) (d8bdc6e) |
| Raw results | not on GitHub: local `loadtest/results`, campaign labels `nq` (A), `nd` (B), `cb` (C), `nb200` / `nd200` / `cb200` (200 users) |
| Combined image used for B and C runs | not on GitHub: local branch `aggregator-stress-snapshot` (throwaway commits, not for merge) |
