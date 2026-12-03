# Coalescing sync queue: what changed, test results and conclusions

December 2026. Local lab results on one laptop; treat the numbers as a comparison between variants, not as
production capacity.

## What this branch changes

Every incremental refresh of `board.eagle_row` is now asynchronous. A source write only records which eagles need a
refresh, in its own transaction; the service pods recompute them afterwards.

- **Queue** (`db/board/10-board-tables.sql`): `board.eagle_sync_queue` holds at most one row per eagle, with a
  `revision` taken from a sequence. `board.queue_eagles()` upserts in id order with duplicates removed and takes no
  advisory lock. Installing over the earlier append-only queue converts it in one transaction and keeps one row per
  eagle with its oldest waiting time.
- **Triggers** (`db/board/12-board-source-triggers.sql`): `board.sync_or_queue_eagles()` always queues;
  `board.inline_limit()` is removed. A failed queue write fails the source write.
- **Worker** (`db/board/13-board-maintenance.sql`): `board.sync_queued_eagles()` claims eagles with
  `pg_try_advisory_xact_lock`, reads revisions after the locks are held, refreshes, and deletes a request only if its
  revision is unchanged. Queue rows locked by a source write are skipped, never waited for. A failing eagle is retried
  alone after 5 s, doubling to 5 minutes; a new request clears its failures.
- **Service**: the idle poll is 200 ms (was 5 s); queue statistics keep a 5 s interval.

Concurrency guarantees and their limits:

- A change that commits during a refresh changes the revision, so its request survives the worker's delete.
- Two workers never compute the same eagle at once; a busy eagle is skipped.
- Refreshed rows, change-log rows and the removal of served requests commit together; a crash before commit leaves
  every request in place.
- Source writes still wait briefly on another uncommitted request for the same eagle and on a worker's final delete.
  Source transactions that queue the same eagles in opposite orders across several statements can still deadlock.

Metric semantics: a queue row is one pending eagle, not one source change. "Oldest pending" is the longest wait for a
refresh that covers all of an eagle's requests; repeated requests do not restart it.

## Tests

- `packages/service/test/eagle-sync-queue.integration.spec.ts`: 14 tests covering the 11 concurrency cases, the
  migration from the append-only queue, and a failed queue write failing the source write. Races are staged with open
  transactions and observed lock waits, not sleeps.
- `packages/service/test/board-install.integration.spec.ts` and `scripts/test/database.spec.mjs` were updated where
  they assumed inline sync; both pass, including the catalog check against `db/checks/local-expected.json`.
- The wider service integration suite was failing before this change (29 of 31 files, mostly imports of modules that
  no longer exist) and fails in the same places after it.

## Stress test

Three variants were run under the same load:

- **Inline triggers**: the previous behaviour (sync inside the source write for up to 200 eagles, 5 s queue poll).
- **Aggregator**: no triggers; separate polling services maintain the flat table. Its code is not on this branch.
- **Coalescing queue**: this branch.

Setup: about 216,800 eagles; a primary and one streaming standby (board reads go to the standby); four service pods
with 1536 MiB and no CPU cap; boards of 5k-60k eagles. Each variant ran four 180 s runs: 10 users at normal write
rates; 50 users at normal rates, at ten times the rates, and with a bulk sync of 10% of the eagles plus a 2087-prey
wolf burst. Normal write rate is about 7 source transactions per second across 22 streams.

The runs were done twice: on an emulated amd64 Postgres image (`emulated-comparison.md`) and on a native arm64 image
(`native-comparison.md`). The native numbers below are the ones to use.

### Source write transactions, native (ms)

| Write load | Inline triggers median / p95 / max | Aggregator median / p95 / max | Coalescing queue median / p95 / max |
|---|---|---|---|
| Normal | 2.9 / 17.0 / 86 | 2.5 / 7.6 / 52 | 2.8 / 9.4 / 203 |
| Ten times | 3.4 / 24.3 / 645 | 2.1 / 8.8 / 193 | 2.7 / 10.9 / 172 |
| Bulk | 3.6 / 31.9 / 337 | 2.7 / 11.0 / 153 | 3.3 / 12.8 / 161 |

### Change-to-board latency and queue lag, native

| Measure | Inline triggers | Aggregator | Coalescing queue |
|---|---|---|---|
| Change-to-board at 10 users, median / p95 (ms) | 151 / 252 | 227 / 375 | 207 / 378 |
| Oldest pending eagle, worst sampled (s) | 3.7-5.0 | not applicable | 0.2-0.7 |

### Primary CPU and WAL, native

| Run | Primary CPU % (inline / aggregator / queue) | WAL MB per minute (inline / aggregator / queue) |
|---|---|---|
| 10 users, normal | 5.8 / 6.5 / 8.8 | 33 / 15 / 51 |
| 50 users, normal | 3.0 / 4.4 / 17.0 | 23 / 51 / 68 |
| 50 users, ten times | 69 / 46 / 58 | 351 / 264 / 276 |
| 50 users, bulk | 8.4 / 13.4 / 16.6 | 124 / 98 / 101 |

Every variant's flat table matched an independent oracle query exactly after its campaign (0 missing, extra or
different rows). No source write failed in any run.

## Conclusions

1. **The queue does what it was meant to do for writes.** Source-write p95 falls from 17.0 ms to 9.4 ms at normal
   rates and from 24.3 ms to 10.9 ms at ten times the rate. Writes that fan out to many eagles gain the most: a boar
   edit goes from a 19.4 ms median to 3.4 ms.
2. **It costs about 55 ms of change-to-board time** at 10 users (207 ms against 151 ms median), the price of the
   200 ms poll.
3. **The workers keep up.** The oldest pending eagle stayed under 0.7 s in every run, including ten times the write
   rate and the bulk sync.
4. **It does not make the database cheaper at normal rates.** Primary CPU at 50 users is 17% against 3% inline. The
   cause was not isolated; four pods polling every 200 ms and the refresh notification written for every refreshed
   eagle are the likely contributors. Under heavy writes it is cheaper than inline (58% against 69%).
5. **The worst single write at normal rates got longer** (203 ms against 86 ms). It was not traced; a wait on a
   worker's final queue delete is the likely cause.
6. **Against the aggregator**, the queue is slightly slower on writes and uses more primary CPU, and slightly faster
   to show a change. It keeps the trigger code; the aggregator removes it.

## Limits of these results

- **Read capacity caps the test at 50 users.** At 200 users the single standby ran at about 750% CPU on Docker's 8
  cores and 1,712 of 2,000 boards painted. Even at 50 users, first paint p95 was 16-22 s, over the harness's 5 s
  limit, and most latency probes timed out, so only the 10-user latency figures are reliable. The three variants share
  the same read path, so this affects all of them equally.
- **One 180 s run per variant per scenario.** Differences of a few milliseconds or CPU points are within run-to-run
  variation. Slow effects such as queue-table bloat were not measured.
- **Change-log volume per variant was not compared.**
- **Versions:** the native image is Postgres 14.25 with PostGIS 3.7; the emulated one was 14.13 with PostGIS 3.4.
- **Emulated run only:** the queue variant's write timings were recovered from the replicator's sample buffer, whose
  clock had drifted 68 minutes behind the host.
- The lab scripts that drove these runs (`loadtest/lab/`) and the aggregator package live in the working tree of the
  `aggregator-flat-table` branch and are not part of this branch.
