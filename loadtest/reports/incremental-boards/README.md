# Incremental boards with deltas: what changed, test results and conclusions

December 2026. Local lab results on one laptop; treat the numbers as a comparison between variants, not as
production capacity. This is a prototype: see "Known limits" before relying on it.

## What this branch changes

Until now every change that affected an open board re-ran the full board statement on the read database and sent
the whole result (up to 10,000 eagle ids) to every subscriber again. This branch changes the read side only; the
database schema and the change log are untouched.

- **Incremental board state** (`packages/service/src/board/incremental/`): each shared board keeps every member in
  pod memory, including those beyond the display limit, with its group path and its place in the sort order. The
  first fetch reads all members. Later fetches ask the read database only about the eagles that changed (which of
  them match now, with their group keys and sort value, using the board statement's own conditions and expressions)
  and apply the answer. Changes are coalesced by eagle while they wait.
- **Full read as the fallback:** a preset or label change, missed changes, new dependency keys, a different preset
  expansion, or more than 2,000 changed eagles in one fetch reads the board in full again.
- **Delta transport:** a new `boardUpdates` subscription sends one snapshot and then versioned deltas, computed per
  subscription from the result it was sent last. The existing `board` subscription is unchanged.
- **Switches:** `HERD_INCREMENTAL_BOARDS=0` restores a full query per change. `HERD_INCREMENTAL_BOARD_SHADOW=1` also
  runs the full statement in every fetch and counts differences.

It differs from the plan it started from in one way: eagle snapshots are not published in the change log. The pod
reads the changed rows from `board.eagle_row` instead, one small query per board per batch of changes. That keeps
the write path and the log as they are and needs no per-eagle revision contract.

## Correctness checks

- **Against the full board statement** (`packages/service/test/incremental-board-parity.integration.spec.ts`): on
  the fixture for every grouping and sort, and read-only on the lab standby for 80 boards with mixed grouping, sort
  and filters (1.26 million members). The in-memory membership is damaged and then repaired by the delta read; the
  result equals the statement's result in the same snapshot each time.
- **Delta replay** (`packages/service/test/board-delta.spec.ts`): a client applying deltas holds the same result as
  a fresh snapshot after 200 rounds of changes, including moves across the display limit.
- **End to end** (`loadtest/tools/board-convergence.mjs`): 80 boards held by a client applying deltas, under five
  times the write rate plus a 5% bulk sync, compared with the full statement once writes settled. Two runs: 2,285
  and 1,568 deltas, 0 mismatches.
- The wider service unit suite was failing on `main` before this change and is not changed by it.

## Stress test

Same lab as the write-path comparison: about 216,800 eagles; a primary and one streaming standby (board reads go to
the standby); four service pods with 1536 MiB and no CPU cap; boards of 5k-60k eagles (21,300 on average); 180 s
per run. Normal write rate is about 7 source transactions per second.

The incremental runs used the coalescing-queue write path (branch `coalescing-sync-queue`), combined with this
branch in a local snapshot. The baseline column is that write path with a full query per change. Raw tables:
`native-comparison.md` (inline triggers / aggregator / coalescing queue / queue + incremental boards) and
`users200-comparison.md`.

### 50 users, normal write rate

| Measure | Coalescing queue | Queue + incremental boards |
|---|---|---|
| Change-to-board, median / p95 (ms) | 1,346 / 2,825 | 194 / 413 |
| Latency probes answered / missed | 20 / 64 | 56 / 0 |
| First paint, median / p95 (ms) | 3,112 / 21,521 | 1,622 / 13,543 |
| Board updates delivered | 2,042 | 5,987 |
| Update traffic (MB in 180 s) | 1,684 | 11 |
| Primary CPU, mean (%) | 17.0 | 7.7 |
| Pod CPU, mean per pod (%) | 8.3 | 16.9 |
| Pod memory, peak (MiB) | 481 | 914 |

### 50 users, ten times the write rate

| Measure | Coalescing queue | Queue + incremental boards |
|---|---|---|
| Change-to-board, median / p95 (ms) | 2,049 / 2,754 | 915 / 1,881 |
| Latency probes answered / missed | 4 / 88 | 52 / 3 |
| First paint, median / p95 (ms) | 6,991 / 38,771 | 4,168 / 23,930 |
| Board updates delivered | 2,064 | 19,762 |
| Update traffic (MB in 180 s) | 1,163 | 108 |
| Primary CPU, mean (%) | 58 | 73 |
| Pod CPU, mean per pod (%) | 7.4 | 40.8 |
| Pod memory, peak (MiB) | 436 | 959 |

### 50 users, bulk sync of 10% plus a wolf burst

| Measure | Coalescing queue | Queue + incremental boards |
|---|---|---|
| Change-to-board, median / p95 (ms) | 647 / 2,848 | 241 / 382 |
| Latency probes answered / missed | 19 / 61 | 53 / 0 |
| First paint, median / p95 (ms) | 8,695 / 31,024 | 5,243 / 16,730 |
| Board updates delivered | 2,125 | 5,751 |
| Update traffic (MB in 180 s) | 1,747 | 12 |
| Pod CPU, mean per pod (%) | 8.1 | 16.6 |
| Pod memory, peak (MiB) | 466 | 923 |

### 10 users, normal write rate

| Measure | Coalescing queue | Queue + incremental boards |
|---|---|---|
| Change-to-board, median / p95 (ms) | 207 / 378 | 231 / 379 |
| First paint, median / p95 (ms) | 59 / 143 | 104 / 225 |
| Update traffic (MB in 180 s) | 332 | 1 |
| Pod memory, peak (MiB) | 175 | 223 |

### 200 users, normal write rate

Both columns are the same image; the baseline has incremental boards switched off.

| Measure | Full query per change | Incremental boards |
|---|---|---|
| Boards painted of 2,000 | 1,694 | 1,711, then the pods were killed for memory |
| Pod memory, peak (MiB) | 908 | 1,532 (the limit) |
| Pod CPU, mean per pod (%) | 7 | 72 |

### Deltas and incremental state separately

A first version of the state (336 bytes per member) was also run at 50 users with full snapshots on the wire. Change
latency improved as much as with deltas (262 ms median), but update traffic rose to 6,564 MB, because updates were
no longer held back by slow queries. Incremental state without deltas is not a usable combination.

## Conclusions

1. **It removes the bottleneck that limited every write-path variant.** At 50 users, inline triggers, the aggregator
   and the coalescing queue all answered a quarter or less of the latency probes, because the standby was saturated
   by full board re-queries. With incremental boards every probe was answered at normal and bulk load, and the
   median change-to-board time fell from 1.3 s to 194 ms.
2. **Update traffic falls by more than 99%**, while almost three times as many updates are delivered.
3. **The cost moves to the pods.** At 50 users pod memory and CPU roughly double; at ten times the write rate pod
   CPU is five times higher.
4. **Memory is the limit.** After compacting the state from 336 to 118 bytes of live heap per member (86 for the
   state, 33 for the result it serves), four 1.5 GiB pods still ran out at 200 users: 2,000 boards hold about 42.7
   million members, about 1.26 GB of live state per pod.
5. **Below saturation it does not help latency.** At 10 users inline sync is still the fastest (151 ms) and this
   path only removes traffic.
6. **First paint is not solved.** Opening a board reads its full membership; first-paint p95 at 50 users is still
   13.5 s.
7. **It is independent of the write path.** It reads the same change log the three write-path variants write and
   could sit on any of them; only the coalescing queue was tested.

## Known limits

- **Text ordering.** Eagle ids and text sort values are ordered by code point in the pod. That matches the lab data
  (digits and same-case codes) under the database's `en_US` collation, but mixed-case or accented values would
  order differently from the board statement.
- **Brief mixed states.** While writes are in flight a board can combine one eagle's new state with another's old
  state, a combination that never existed in the database, because only the eagles the pod has been told about are
  read again. It converges on the next change-log poll. With the shadow check on, 9 of 654 same-snapshot comparisons
  differed in a 10-user run.
- **Selected wolf and hawk labels** are read with each delta; a rename between two reads is corrected by the full
  read its own change event triggers, not atomically.
- **The shared-string table** is bounded but not reference-counted.
- **The Angular client** still uses the snapshot subscription; deltas are exercised by tests and the load-test
  client only.
- **Measurements:** one 180 s run per cell. Source write timings were not captured for the incremental runs (the
  write path is the coalescing queue unchanged). Standby CPU was not sampled, so the reduced read load is inferred
  from latency. How much of the 914 MiB peak at 50 users is transient (parsing full membership reads) was not
  measured.
- The lab scripts that drove these runs (`loadtest/lab/`) live on the `aggregator-services` branch.

## Next steps that the results point to

- Store members as pod-wide integer ids in typed arrays (the per-board id map is 46 of the 86 state bytes); the
  estimate is 30-40 bytes per member.
- Read a board's initial membership in chunks to lower the transient peak, and look at first paint separately.
- More pods: at 118 bytes per member, 200 users need about eight 1.5 GiB pods.
