# Investigate and Fix Concurrent Relationship Discovery in Herd Board

## 1. Problem

There is a potential correctness issue in the current Herd Board synchronization architecture when related source tables are updated concurrently in separate PostgreSQL transactions.

The problem is that the source triggers discover affected eagle IDs before their source transactions commit.

Under PostgreSQL's normal transaction visibility rules, one transaction cannot see another transaction's uncommitted changes. Consequently, two concurrent transactions can each fail to discover a relationship created by the other.

This can leave the Board flat table permanently inconsistent with the committed source data, even though both source transactions succeeded.

## 2. Concrete example

Assume:

- An eagle is identified by `featherCode = 102`.
- A wolf references eagles through its `preyIds` array.
- The Board flat table contains the resolved `wolf_ids`.

The following happens concurrently:

| Step | Transaction A | Transaction B |
|---|---|---|
| 1 | Inserts an eagle with `featherCode = 102` | Adds `102` to a wolf's `preyIds` |
| 2 | Synchronizes the eagle but cannot see B's uncommitted wolf membership | Searches for affected eagles but cannot see A's uncommitted eagle |
| 3 | Writes a flat row without the wolf relationship | Does not discover or queue the eagle |
| 4 | Commits | Commits |

The final committed source data contains the relationship, but the flat table does not.

No additional synchronization is guaranteed to occur.

The Board can remain incorrect until another relevant source update happens or a rebuild is performed.

## 3. Why the existing mechanisms might not prevent this

Investigate the actual implementation and determine whether the following analysis is correct:

- Per-eagle advisory locks protect synchronization of an already-discovered eagle but cannot protect an eagle that was never discovered.
- Moving discovered eagle IDs into an asynchronous queue does not solve the problem if discovery still takes place before the source transaction commits.
- Retrying failed synchronization does not help because neither operation necessarily fails.
- Change-log polling does not help if the required relationship change was never recorded.
- An empty synchronization queue does not guarantee that the flat table matches the source data.
- Increasing polling frequency or decreasing batch sizes does not solve a missed-discovery problem.

Do not assume the issue affects every relationship. Establish exactly which relationships are vulnerable.

## 4. Required investigation

Fully inspect the current SQL implementation, including:

- `sync_eagle_rows`
- `sync_or_queue_eagles`
- `queue_eagles`
- `sync_queued_eagles`
- All affected-ID discovery functions.
- All source trigger functions.
- All relationship calculations in the flat-table synchronization SQL.
- Relevant transaction isolation and locking behavior.
- The synchronization worker and its transaction boundaries.

Trace every source relationship and determine:

1. Which source tables participate.
2. Where and when affected eagle IDs are discovered.
3. Whether discovery depends on data from another concurrently modified table.
4. Whether both sides of the relationship trigger synchronization.
5. Whether the existing mechanism guarantees correctness regardless of transaction execution and commit order.
6. Whether a relationship can be permanently missed.
7. Whether an existing recovery mechanism genuinely resolves it.

Consider inserts, updates, deletes, identifier changes, relationship additions, relationship removals and concurrent modifications.

Provide an evidence-based table identifying every vulnerable and non-vulnerable relationship, with exact SQL functions and explanations.

## 5. Recommended direction: post-commit relationship discovery

Investigate changing concurrency-sensitive synchronization so that affected eagle IDs are discovered after the relevant source transaction commits.

Instead of queueing only the eagle IDs discovered during the source transaction, consider queueing the affected source identifiers or relationship keys.

For example:

- A wolf's membership changes.
- Its trigger records the relevant old and new feather codes in a durable queue.
- The source transaction commits.
- A worker reads the committed queue entry.
- The worker discovers the affected eagles using committed source data.
- The worker synchronizes their flat rows.
- Required change-log records are generated.
- The completed queue work is removed.

The queue insertion must occur atomically with the source modification so that a committed source change cannot silently lose its synchronization request.

### Important correctness requirement

Moving discovery after commit on only one side of a relationship is not necessarily sufficient.

The worker might process one transaction's queued change while another related transaction is still uncommitted.

The design must guarantee that the later committed relevant change also causes the relationship to be resolved correctly.

Analyze all possible commit and processing orders before selecting an implementation.

## 6. Design alternatives

Investigate and compare:

- Keeping the current architecture where correctness is already guaranteed.
- Post-commit discovery only for concurrency-sensitive relationships.
- Post-commit discovery for all source changes.
- A dedicated source-change queue.
- Extending the existing synchronization queue to support source identifiers.
- Other simpler mechanisms that provide equivalent correctness guarantees.

For every alternative, explain:

- Correctness guarantees.
- Transaction visibility.
- Source write overhead.
- Database locking.
- Queue growth.
- Duplicate work.
- Batch processing efficiency.
- Synchronization latency.
- Failure recovery.
- Implementation complexity.
- Impact on existing migrations and runtime code.

Do not automatically introduce additional tables, workers or infrastructure if the existing components can support the required behavior cleanly.

Do not automatically switch to a coalescing queue. The queue architecture is a separate decision.

## 7. Stability and performance requirements

The resulting solution must ensure:

- Committed relevant source changes cannot be silently lost.
- Old and new relationship keys are handled correctly.
- Queue entries are removed only after successful processing.
- Failed processing leaves recoverable work.
- Concurrent workers cannot accidentally delete newly queued work.
- Multiple updates concerning the same eagle do not produce uncontrolled redundant computation.
- Large source updates can be processed efficiently in batches.
- Synchronization latency does not become unnecessarily high.
- Slow or failing entities do not indefinitely delay unrelated work.
- The solution remains correct across worker restarts and multiple service pods.

Preserve existing functionality, including Board selection, grouping, filtering, counts, map data, entity data and filter-option updates.

Prioritize correctness and freshness, while keeping the implementation simple and efficient.

## 8. Expected deliverables

Provide:

1. Complete investigation of the actual current implementation.
2. Confirmation or rejection of the described concurrency risk.
3. A complete affected-relationship matrix.
4. Concrete transaction timelines demonstrating each confirmed problem.
5. Comparison of potential solutions.
6. Your recommended implementation and its justification.
7. Required SQL, migration, table and service changes.
8. Analysis of remaining correctness risks and performance implications.
9. Any unresolved source mappings or assumptions requiring manual decisions.

Use the actual repository as the authoritative source. Do not invent relationships or assume that standalone source definitions exactly match production.

Automated test implementation is outside the current scope.

**The objective is not simply to make synchronization asynchronous. The objective is to guarantee that concurrently committed source changes cannot leave the Board permanently inconsistent because the affected entities were discovered against incomplete transaction visibility.**

Begin with the full investigation and recommended design. Do not make architectural changes until the correctness guarantees and implications of the proposed solution are established.