# Aggregator services: what was built, test results and conclusions

December 2026. Local lab results on one laptop; treat the numbers as a comparison between variants, not as
production capacity.

## What this branch adds

A trigger-free way to keep `board.eagle_row` and `board.change_log` current. The replicators are unchanged; a new
service, `packages/aggregator`, polls the source tables and updates the flat table.

- **One aggregator per entity type** (15: eagle, moose, otter, fox, boar, owl, wolf, hawk, elephant, hornet,
  eaglePolicy, eagleScore, badger, preset, mooseEssence), all run by one process (`main.js run`).
- **Change detection**: each tick reads every `<table>_sync.dataversion`; an aggregator whose version moved drains its
  `<table>_monitor` rows from a stored cursor. Monitor ids commit out of order, so the cursor stops below a gap until
  the missing transaction is visible or known to be gone.
- **Sequence and hash per part**: the flat row is split into parts (eagle, fox, boar, moose, otter, wolf, hawk,
  elephant, hornet, policy, score). Each part stores the monitor sequence that last wrote it and a hash of the source
  fields it is built from (`db/board/30-board-aggregator.sql`). A flat row is written only when a part's hash
  changed, and the change log names the changed fields.
- **Change log**: the aggregators write the same kinds of change-log rows the triggers write, in the same
  transaction as the flat-row change.
- **Concurrency**: READ COMMITTED transactions, per-eagle advisory locks (the same key the trigger variant uses),
  chunks of 500 eagles, retry on deadlock or serialization failure. A session advisory lock per entity keeps one
  instance active.
- **Commands**: `run`, `build` (initial build and cursor setup), `reconcile [--dry-run]`, `verify` (compares the flat
  table with an independent query over the source tables).
- **Install**: `db/install-sequence.json` has a `boardAggregator` section, and
  `node scripts/database.mjs install --aggregator` installs it. No board triggers are created.

Known gaps:

- A deleted badger does not yet produce its entity-data change-log row.
- Flat rows are about 13% larger (219 MB against 194 MB for 216k eagles) because of the per-part columns.
- Change-log equivalence with the triggers is covered by the integration tests, not compared row by row under load.

## Tests

`packages/aggregator/test/aggregator.integration.spec.ts`: 14 tests against a disposable database (default
`postgres://postgres@127.0.0.1:55443/postgres`, override with `AGGREGATOR_TEST_PG_URL`). They cover the initial
build, every entity type's edits, inserts and deletes, no-op rewrites, and a monitor row that commits after a later
one. All pass on this branch.

```bash
npx vitest run --config vitest.integration.config.ts packages/aggregator
```

## Stress test

Three variants were run under the same load:

- **Inline triggers**: the existing behaviour (sync inside the source write for up to 200 eagles).
- **Aggregator**: this branch, one container limited to 1 CPU and 400 MiB, polling every 200 ms.
- **Coalescing queue**: triggers that only queue, with pods refreshing asynchronously (branch
  `coalescing-sync-queue`; its code is not on this branch).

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

### Change-to-board latency at 10 users, native (ms)

| Measure | Inline triggers | Aggregator | Coalescing queue |
|---|---|---|---|
| Median / p95 | 151 / 252 | 227 / 375 | 207 / 378 |

### Primary CPU and WAL, native

| Run | Primary CPU % (inline / aggregator / queue) | WAL MB per minute (inline / aggregator / queue) |
|---|---|---|
| 10 users, normal | 5.8 / 6.5 / 8.8 | 33 / 15 / 51 |
| 50 users, normal | 3.0 / 4.4 / 17.0 | 23 / 51 / 68 |
| 50 users, ten times | 69 / 46 / 58 | 351 / 264 / 276 |
| 50 users, bulk | 8.4 / 13.4 / 16.6 | 124 / 98 / 101 |

Every variant's flat table matched the independent `verify` query exactly after its campaign (0 missing, extra or
different rows). No source write failed, and the aggregator logged no errors or retries. Its lag when each run's
counters were read was 0 monitor rows, except 4 rows still in flight at the end of the ten-times run.
`native-comparison.md` has its per-entity counters after each run.

## Conclusions

1. **Source writes are fastest with the aggregator.** p95 falls from 17.0 ms to 7.6 ms at normal rates and from
   24.3 ms to 8.8 ms at ten times the rate, because a write no longer does any flat-table work. Writes that fan out
   gain the most: a boar edit goes from a 19.4 ms median to 2.1 ms.
2. **It is the cheapest on the primary under heavy writes** (46% CPU against 69% inline at ten times the rate) and
   close to inline at normal rates.
3. **It costs about 75 ms of change-to-board time** at 10 users (227 ms against 151 ms median), the price of the
   200 ms poll.
4. **The hash check avoids most eagle writes.** Over the native campaign 45,506 eagle changes were examined and
   10,023 led to a flat-row write.
5. **Wolf changes are the heaviest work**: 49 s of aggregator time for 2,117 wolf changes touching about 65k flat
   rows over the native campaign.
6. **Trade-offs against triggers**: no trigger code to maintain and no flat-table work inside source writes, in
   exchange for a new service to deploy and monitor, a slower initial build (101 s against 42 s on the emulated
   database) and slightly larger rows.

## Limits of these results

- **Read capacity caps the test at 50 users.** At 200 users the single standby ran at about 750% CPU on Docker's 8
  cores and 1,712 of 2,000 boards painted. Even at 50 users, first paint p95 was 16-22 s, over the harness's 5 s
  limit, and most latency probes timed out, so only the 10-user latency figures are reliable. The three variants share
  the same read path, so this affects all of them equally.
- **One 180 s run per variant per scenario.** Differences of a few milliseconds or CPU points are within run-to-run
  variation.
- **Synthetic data**: the dataset came from an older lab database; eagle `attackableIds` were filled from badger refs.
- **Versions**: the native image is Postgres 14.25 with PostGIS 3.7; the emulated one was 14.13 with PostGIS 3.4.

## Reproducing the runs

The lab scripts are in `loadtest/lab/`: `cluster.sh` (primary and standby; set
`HERD_LAB_PG_IMAGE=herd-lab-postgis:14-arm64` after building `postgres-native/Dockerfile` on arm64 hosts),
`copy-dataset.sh`, `replicator.sh`, `generate-catalog.mjs`, `variant.sh triggers|aggregator`, `snapshot.sh`,
`image.sh`, `campaign-small.sh <label>` (the campaign used here), and `compare.mjs`.

Two things outside this branch are needed to run them:

- `loadtest/run-matrix.mjs` at this branch's base counts `board.eagle_row WHERE kind=0`, a column that table does not
  have. The one-line fix (count without the filter) exists only as an uncommitted edit in the working tree the tests
  were run from.
- The compose file's default network is `herd-cluster-net`; the lab cluster uses `herd-standalone-cluster-net`.
  `run.sh` sets `HERD_DATABASE_NETWORK` for the harness; set it yourself when starting the pods with
  `docker compose up`.
