# Herd Board — Complete Database Correctness, Synchronization, Migrations and Production Stability Review

## 1. Objective

Perform a complete, evidence-based investigation of the current Herd Board database architecture, identify all remaining correctness and stability problems, and resolve all confirmed issues that can be resolved safely.

The main objectives are:

- No committed source changes are silently missed.
- No synchronization requests are lost.
- The flat table accurately represents the committed source data.
- Updates reach users as quickly as reasonably possible.
- Large updates and concurrent changes are handled efficiently.
- Slow or failing entities do not unnecessarily delay other entities.
- Initialization is understandable, efficient, recoverable and measurable.
- The complete database infrastructure is managed through readable Hasura migrations.
- The system remains functional under normal load, high load and degraded capacity.

This is not a superficial review. Investigate the actual implementation, relevant callers, database behavior and dependencies before reaching conclusions.

## 2. General requirements

Use the current repository and migration branch as the authoritative implementation reference.

If working in the actual production repository, map every standalone definition to its actual equivalent. Explicitly document any unresolved mapping or behavior.

Apply the following principles throughout:

- Prefer correctness and freshness.
- Prefer simple, idiomatic and maintainable implementations.
- Avoid unnecessary abstractions, services, guards, configurations and infrastructure.
- Do not introduce arbitrary limitations to hide performance problems.
- Do not silently change existing business behavior.
- Do not assume that a mechanism is correct merely because it appears reasonable.
- Distinguish confirmed defects, conditional risks, performance concerns and unresolved questions.
- Verify PostgreSQL and Hasura behavior against the actual supported versions.
- Preserve all existing Board, entity, map, grouping, filtering, counting and filter-option functionality.
- Keep the previously approved architecture decisions unless evidence establishes a reason to revisit them.
- Automated test implementation is outside the current scope.
- Do not deploy to production.

For every issue, provide:

1. Current implementation.
2. Exact affected files and functions.
3. Concrete problematic scenario.
4. Evidence confirming or rejecting the problem.
5. Correctness and performance implications.
6. Available solutions.
7. Recommended solution and justification.
8. Required implementation changes.
9. Remaining decisions, if any.

Do not implement speculative architectural changes before establishing their implications.

---

# Part A — Synchronization correctness

## A1. Concurrent relationship discovery

Investigate the possibility of permanently missing relationship changes when related source tables are modified concurrently.

### Example

Transaction A inserts an eagle with `featherCode = 102`.

Transaction B adds `102` to a wolf's `preyIds`.

While both transactions are still uncommitted:

- A synchronizes the eagle but cannot see B's membership modification.
- B searches for affected eagles but cannot see A's inserted eagle.

Both transactions commit.

The source data now contains the relationship, but the Board flat row does not.

No additional synchronization is necessarily scheduled.

### Investigate

- Every source relationship used by the flat table.
- The timing of affected-ID discovery.
- PostgreSQL transaction visibility.
- Source trigger execution.
- Per-eagle advisory locks.
- Inline synchronization.
- Queued synchronization.
- Whether both sides of each relationship trigger synchronization.
- Whether a later committed change always repairs the relationship.

Analyze every relevant execution and commit order, not only the example above.

### Required solution

Investigate durable post-commit affected-ID discovery.

Instead of discovering all affected eagle IDs within the source transaction, consider recording the source identifiers and relevant old/new relationship keys transactionally.

A worker can then discover affected eagles after the source change commits.

However, simply delaying discovery on one side is not necessarily sufficient. The solution must guarantee correctness regardless of which source transaction commits first and when workers process the queued work.

Evaluate:

- Post-commit discovery only for vulnerable relationships.
- Post-commit discovery for all source changes.
- Extending the existing queue.
- A separate source-change queue, if justified.
- Other simpler mechanisms that provide equivalent correctness.

Do not automatically introduce another queue or worker.

Produce a complete relationship matrix identifying vulnerable and non-vulnerable relationships and explaining why.

## A2. Missing update notifications

Investigate whether every relevant source modification produces all necessary synchronization and notification events.

Trace all dependencies of:

- Flat-table columns.
- Board selection.
- Grouping.
- Sorting.
- Filters.
- Counts.
- Map fields.
- Entity documents.
- Entity versions.
- Filter options.
- Preset expansions.
- Direct source-table queries.

Pay particular attention to changes that do not modify any flat-table value but still modify an entity document or another live query result.

The flat-row no-op guard must not accidentally suppress required notifications.

Verify:

- Inserts and deletes.
- Changes to primary identifiers.
- Changes to foreign identifiers.
- Old and new relationship membership.
- Array membership removal and addition.
- Array reordering and duplicate members.
- Nullable fields.
- Source-only names and labels.
- Changes to document fields.
- Changes to filter-option sources.
- Changes to preset relationships.

Produce a complete dependency and notification matrix.

Do not rely exclusively on `updatedAt` if relevant values can change without it.

## A3. Simultaneous updates to the same entity

Investigate what happens when many source entities change concurrently and affect the same eagle.

Examples:

- Several wolves are modified.
- A mission and a plan change.
- The eagle itself changes.
- Several queue entries are generated for the same eagle.
- Multiple pods process different entries referring to the same eagle.

Establish whether:

- Synchronization always computes the latest committed source values.
- A later synchronization can overwrite newer state with older state.
- Locks protect the complete calculation and write operation.
- Newly queued work can be deleted accidentally.
- Duplicate processing is harmless or excessively expensive.
- Final Board state is correct regardless of processing order.

For correctness, not every intermediate source state necessarily needs to be published to clients. However, every relevant committed source change must contribute to convergence on the correct latest state.

---

# Part B — Queue processing and batch stability

## B1. Failed queue entries can starve indefinitely

Inspect `board.sync_queued_eagles()`.

The current implementation processes fresh entries first and previously failed entries only when capacity remains.

If fresh entries continuously fill the batch, previously failed entries may never receive another processing opportunity.

Investigate:

- Fairness between fresh and failed work.
- Retry ordering.
- Permanently failing entities.
- Whether failures receive sufficient processing opportunities.
- Whether a failing entity can block healthy entities.

Recommend the simplest reliable scheduling policy.

Do not blindly prioritize failed entries over all fresh work, as that may create the opposite starvation problem.

## B2. Batch timeout prevents individual fallback

Inspect the SQL exception handling and the service worker.

The current synchronization function attempts a full batch and falls back to processing individual entries when certain errors occur.

PostgreSQL's `WHEN OTHERS` does not catch `QUERY_CANCELED`, including statement timeout cancellation.

Therefore, a timed-out batch can roll back entirely without reaching the individual-entry fallback.

Investigate whether the worker can repeatedly select and time out on the same problematic batch.

Example:

- A batch contains 500 queue entries.
- One entity is extremely expensive to synchronize.
- The batch reaches its statement timeout.
- The entire transaction rolls back.
- The same queue entries are selected again.
- The same problem repeats.

This can delay hundreds of otherwise healthy entries.

### Required solution

Establish a recovery mechanism for failed batch transactions that allows healthy work to continue.

Compare:

- Retrying the same batch.
- Splitting failed batches.
- Processing problematic entries individually.
- Temporarily isolating failed entries.
- Adaptive batch reduction after confirmed failures.
- Other simpler alternatives.

Do not merely increase statement timeouts.

Do not swallow cancellation errors indiscriminately, particularly during shutdown.

Failed work must remain durable and recoverable.

## B3. Premature worker-loop termination

Inspect the worker logic that terminates processing when:

`syncRowCount < SYNC_BATCH_SIZE`

The number of successfully synchronized rows does not necessarily indicate whether more work is available.

A batch may claim 500 entries, successfully process 499, and leave thousands of unrelated entries waiting.

Investigate the distinction between:

- Claimed entries.
- Successfully processed entries.
- Failed entries.
- Locked entries.
- Remaining eligible work.

The worker should continue processing while productive work is available.

Avoid unnecessary waits while substantial work remains, but also avoid a tight retry loop against permanently failing work.

Keep the SQL return contract simple and make the meaning of its returned values explicit.

## B4. Queue entries and entity IDs are not the same thing

The current batch size refers to queue rows, not necessarily distinct eagle IDs.

A batch of 500 entries could represent:

- 500 distinct eagles.
- 100 distinct eagles with five updates each.
- A single eagle updated 500 times.

Investigate how this affects:

- Actual synchronization throughput.
- Duplicate computation.
- Change-log generation.
- Queue deletion.
- Worker scheduling.
- Advisory lock contention.

The batch implementation should not perform unnecessarily repeated synchronization of the same entity.

Preserve append-only semantics unless a separately justified architectural decision changes them.

## B5. Cross-worker contention

`FOR UPDATE SKIP LOCKED` prevents multiple workers from claiming the same queue row.

It does not prevent different workers from claiming different rows concerning the same eagle.

Investigate:

- Multiple workers processing the same eagle.
- Waiting on per-eagle advisory locks.
- Duplicate computation.
- Whether workers hold other useful queue entries while waiting.
- Whether one hot entity can delay many unrelated entities.
- Whether increasing pod count actually improves throughput.

Compare append-only and coalescing approaches using concrete evidence.

Do not switch to coalescing solely because duplicate rows are theoretically possible.

## B6. Queue deletion correctness

Verify that queue entries are removed only when their corresponding work has successfully completed.

Establish what happens if:

- New entries are inserted while an eagle is being synchronized.
- A pod crashes after claiming entries.
- A pod crashes after writing flat rows.
- A pod crashes before deleting queue entries.
- A database transaction rolls back.
- A batch partially fails.
- Several workers process the same entity.
- A source change occurs immediately before or after synchronization.

The flat-row write, required change-log writes and completion of the claimed work must have appropriate transactional guarantees.

No committed source change may disappear because of queue deletion or acknowledgement timing.

## B7. Fixed batching and worker waits

Review the existing settings:

- Inline threshold: 200 affected IDs.
- Queue batch size: 500 rows.
- Maximum batches per worker iteration: 20.
- Synchronization interval: 5 seconds.
- Synchronization statement timeout: 600 seconds.

These are starting values from the reference implementation, not automatically correct production settings.

For each setting, establish:

- Why it exists.
- What problem it solves.
- Whether the current value is justified.
- What happens at different values.
- Whether the setting should exist at all.
- Whether it affects correctness or only performance.

Specifically investigate why the worker waits after an incomplete batch or failure.

Prefer continuous productive processing and freshness over artificial minimum processing intervals.

---

# Part C — Database locking and source-write interference

## C1. Inline synchronization overhead

The current design can perform substantial Board computation inside the original source transaction.

Even when an update is queued, affected-ID discovery may still perform expensive work before the source transaction commits.

Investigate:

- Trigger execution duration.
- Source transaction duration.
- Source table lock duration.
- Relationship discovery queries.
- Flat-row computation.
- Advisory lock waiting.
- Index maintenance.
- Change-log generation.
- Replication throughput.

Compare inline synchronization, asynchronous synchronization and hybrid approaches.

Favor asynchronous processing where it provides better source-system isolation and correctness.

Do not allow Herd Board unnecessarily to interfere with the original source system.

## C2. Advisory lock correctness

Review the existing per-eagle advisory lock mechanism.

Establish:

- What exactly the lock protects.
- When it is acquired.
- When it is released.
- Whether all synchronization paths use it.
- Whether the value used to calculate the lock is stable.
- Whether concurrent transactions acquire locks consistently.
- Whether the lock is genuinely necessary under the proposed queue architecture.

Do not remove locks without proving that synchronization remains correct.

Do not retain unnecessary locks merely because they were previously implemented.

## C3. Deadlocks across complete transactions

The current implementation sorts advisory locks within individual synchronization calls.

This does not necessarily guarantee consistent ordering across an entire transaction.

For example:

- Transaction A already holds the lock for eagle 1 and later requests eagle 2.
- Transaction B already holds the lock for eagle 2 and later requests eagle 1.

This can occur across multiple source statements, multiple synchronization calls, fresh and failed work, or fallback processing.

Investigate all actual transaction and lock boundaries.

Determine whether deadlocks cause:

- Synchronization retries.
- Source transaction failures.
- Queue delays.
- Repeated failed work.
- Incorrect health reporting.

Design a simple lock strategy with predictable recovery rather than introducing additional unnecessary locks.

---

# Part D — Initialization and Hasura migrations

## D1. Readable migration organization

Use the actual repository's existing Hasura migration and metadata structure.

Do not concatenate the entire database installation into one enormous SQL file.

Organize the migrations into cohesive, independently reviewable responsibilities:

1. Board schema.
2. Board tables and constraints.
3. Board indexes.
4. Required source indexes.
5. Flat-row synchronization.
6. Synchronization queue.
7. Source trigger functions.
8. Source trigger installation.
9. Maintenance and rebuild.
10. Health and consistency mechanisms.
11. Initial build and validation.

Split large groups further when justified by clarity.

Every migration must include an appropriate `up.sql` and `down.sql`.

Do not modify already-applied migration versions.

Preserve existing source objects and unrelated Hasura metadata.

## D2. Service readiness before successful initialization

The current readiness endpoint can become successful once the database monitor establishes its baseline, even if the Board flat table has not been populated.

Investigate the actual deployment lifecycle.

The service must not begin serving normal Board results before initialization has successfully completed.

Determine whether the existing deployment mechanism provides a sufficient guarantee or whether a lightweight explicit readiness condition is necessary.

Avoid expensive full-table consistency checks on every readiness request.

## D3. Exact initialization flow

Make every phase of the initial build explicit and reviewable.

Investigate and document:

1. Prerequisites.
2. Source writer coordination.
3. Board service shutdown, if required.
4. Source index availability.
5. Trigger installation timing.
6. Flat-table population.
7. Batch selection and ordering.
8. Shared row computation.
9. Initial index maintenance.
10. Statistics preparation.
11. Consistency validation.
12. Change-log handling.
13. Transaction completion.
14. Service startup.
15. Safe resumption of source writes.

Explain precisely what happens if any stage fails.

The initial build must work through the existing Hasura deployment process without unnecessary manual SQL execution.

## D4. Transaction-level lock accumulation during initialization

The current `sync_eagle_rows()` implementation acquires transaction-level advisory locks for individual eagles.

If initialization processes all eagles inside one enclosing transaction, those locks can accumulate across all batches until that transaction commits.

Processing 500 entities per loop does not automatically limit the transaction to 500 held locks.

Investigate:

- Actual PostgreSQL lock behavior.
- Shared lock memory.
- `max_locks_per_transaction`.
- Number of source entities.
- Lock duration.
- Whether lock exhaustion is possible.

The reference implementation separates shared row-writing logic from the runtime synchronization wrapper.

During controlled initialization, the same computation can run without per-eagle advisory locks only if concurrent relevant writes are provably excluded.

Verify this approach against the actual repository.

Preserve runtime synchronization correctness.

## D5. Initial build bottlenecks

Investigate every expensive operation in initialization.

Specifically:

- Keyset pagination.
- Source-table scans.
- Reverse relationship joins.
- Array and JSONB membership queries.
- Lateral joins.
- Aggregations.
- Geography calculations.
- Primary key writes.
- GIN, GiST and B-tree index maintenance.
- Change-log generation.
- WAL generation.
- Temporary disk usage.
- Memory usage.
- Database CPU and I/O.
- Transaction and lock duration.
- Hasura, database and deployment timeouts.

Investigate whether the batch size of 500 is appropriate.

Determine whether indexes should be created before or after initial population.

Investigate whether `CLUSTER` provides a measurable runtime benefit that justifies its initialization cost.

Investigate whether the full validation pass duplicates expensive computation unnecessarily.

Do not remove required validation or indexes merely to make initialization faster.

Produce a phase-by-phase timing and bottleneck report using available evidence.

If runtime measurements are unavailable, provide the exact measurement commands and explain what remains unknown.

## D6. Initial build failure handling

The original initialization script displays health and consistency information but does not necessarily raise an exception when validation fails.

It can also stop processing the queue when zero entries were successfully synchronized, even when unresolved entries remain.

Establish explicit mandatory initialization success conditions.

If initialization fails:

- Stop deployment.
- Surface useful diagnostic information.
- Do not start the service normally.
- Do not declare the database ready.
- Roll back the affected migration as appropriate.
- Provide a clear recovery or rollback procedure.

Do not silently ignore failed queue entries.

## D7. Change-log handling during initialization

Investigate the purpose of creating change-log records during initial population and subsequently clearing them.

Determine whether initial notifications are necessary when no Board service is running.

Consider avoiding unnecessary initialization log writes if this can be done cleanly without duplicating synchronization business logic.

Never clear the live change log while consumers depend on it.

Do not silently remove unprocessed synchronization work.

Establish how active monitors behave if initialization or a rebuild takes place during service operation.

## D8. Complete rollback support

Provide complete rollback migrations in dependency-safe order.

A failed transactional migration rolls back its own SQL operations. Previously successful Hasura migrations may remain applied.

Document the actual deployment rollback procedure for the partially completed migration sequence.

Rollback must not:

- Delete original source data.
- Remove unrelated source objects.
- Drop existing source-owned indexes.
- Remove unrelated triggers.
- Modify unrelated Hasura metadata.

Avoid broad `CASCADE` operations.

Verify index and trigger ownership.

Keep individual migrations readable rather than forcing everything into a single file solely for global transaction rollback.

---

# Part E — Source schema changes and table replacement

## E1. Full source table replacement

The actual source system independently rebuilds source tables and then switches the replacement tables into place.

Investigate the exact production mechanism.

Do not assume that source triggers, indexes or database dependencies automatically follow a replacement table merely because its name is identical.

For each replaced table, determine:

- How replacement is performed.
- Which table objects are renamed, dropped or recreated.
- Whether Board triggers survive.
- Whether required source indexes survive.
- Whether required permissions survive.
- What happens to source writes during the replacement.
- What happens to Board readers during the replacement.
- How new entities are detected.
- How removed entities are detected.
- How changed entities are detected.
- How affected relationship keys are discovered.
- How pending queue work remains correct.
- How all necessary Board and direct-source query invalidations occur.

Design a reliable integration with the actual replacement process.

The source replacement process is under our control, so prefer integrating into that mechanism instead of creating unnecessary detection infrastructure.

If source writers are temporarily paused during replacement, establish the exact boundaries of that guarantee.

## E2. Source table structure changes

Investigate what happens when the actual source schema changes:

- Column added.
- Column removed.
- Column renamed.
- Column type changed.
- Nullability changed.
- Relationship representation changed.
- Table moved or renamed.
- Index removed or replaced.

Determine whether deployment fails clearly, continues correctly, or silently produces incorrect results.

Do not introduce generic schema-management infrastructure unless needed.

Provide a practical migration strategy and explicit integration requirements for future source changes.

## E3. TRUNCATE and bypassed triggers

Inspect whether any real source operations use TRUNCATE, table replacement, replication modes or other mechanisms that bypass normal source trigger behavior.

Do not add generic TRUNCATE handling if the actual source system does not use TRUNCATE.

Handle the mechanisms that actually exist.

Every supported source replacement or bulk-load method must preserve Board correctness.

---

# Part F — Health, observability and recovery

## F1. Missing triggers are not detected reliably

The current trigger health view counts existing triggers that are incorrectly enabled.

That does not necessarily detect missing triggers.

If every expected trigger is removed, the number of incorrectly enabled triggers can still be zero.

Investigate the expected-trigger verification script and normal runtime health behavior.

Validate:

- Every expected trigger exists.
- It belongs to the correct actual source table.
- It executes the correct function.
- Its event, timing and transition tables are correct.
- It has the required enabled state.
- Source replacement has not attached the trigger to an obsolete table.

Do not perform expensive inventory checks on every ordinary request.

Find the appropriate deployment, replacement and operational verification boundaries.

## F2. Missing indexes are not detected reliably

The existing validation checks for invalid or unready indexes.

However, a required index that does not exist is neither invalid nor unready.

Establish how to verify all required indexes and their actual definitions, including:

- Columns and ordering.
- Index method.
- Operator classes.
- Partial predicates.
- Validity.
- Ownership.
- Equivalent source-owned indexes.

Do not require unrelated source indexes merely because they exist in the standalone environment.

## F3. Queue health does not guarantee correctness

An empty queue does not prove that all source changes were successfully discovered.

A healthy worker does not prove that the flat table matches the source data.

Investigate which health checks detect:

- Missing synchronization work.
- Failed synchronization work.
- Stale flat rows.
- Missing triggers.
- Missing indexes.
- Growing queue lag.
- Stopped workers.
- Database outages.
- Replica lag.

Avoid misleading health indicators and excessive health infrastructure.

Establish a reasonable recovery and reconciliation strategy for genuine inconsistencies.

## F4. Queue monitoring overhead

The service periodically calculates exact queue counts, failed row counts and queue age.

With several pods and a substantial backlog, these monitoring queries may become expensive themselves.

Investigate:

- Query frequency.
- Actual scan cost.
- Queue indexes.
- Duplicate monitoring across pods.
- Queue statistics staleness.
- Whether monitoring contributes significant database load.

Keep useful observability but avoid making backlog monitoring worsen the backlog.

## F5. Timestamp semantics

The current `queued_at` and `changed_at` defaults use `now()`.

In PostgreSQL, `now()` represents the transaction start time, not the exact insertion or commit time.

Investigate how this affects:

- Queue age.
- Queue freshness measurements.
- Change-log retention.
- Long-running source transactions.
- Synchronization latency measurements.

Determine the appropriate timestamp semantics for each use case.

Do not confuse queue insertion time, transaction start time and actual commit time.

## F6. Failure visibility and recovery

For every important failure scenario, specify:

- What is rolled back.
- What remains durable.
- What is retried.
- What is reported.
- Whether unrelated work continues.
- Whether manual intervention is required.

Use clear operational error messages.

Do not silently discard problematic work or automatically rebuild the entire database for every minor error.

---

# Part G — Change-log correctness and performance

## G1. Unbounded change-log polling

The current monitor reads all relevant newly visible change-log records in one polling operation.

Investigate what happens after:

- Extended polling interruption.
- Large source transactions.
- Large synchronization batches.
- Significant change-log backlog.
- Pod restart.
- Database overload.

Determine whether large results can cause:

- Excessive memory consumption.
- Query timeouts.
- Large network transfers.
- Long event processing.
- Repeated polling failures.
- Delayed updates to all users.

Do not automatically reintroduce arbitrary per-poll resource budgets or pagination.

Measure the actual problem and determine the simplest reliable recovery mechanism.

If pagination is necessary, it must preserve transaction-visibility correctness and late-commit handling.

## G2. Invalid change-log records can block subsequent updates

The change-event decoder rejects unknown change kinds, operations and impact codes.

If an incompatible record is stored, polling may repeatedly fail on the same range without advancing.

Investigate:

- Database constraints.
- Supported change kinds.
- Supported operations.
- Supported impact combinations.
- Older service compatibility.
- Migration ordering.
- Rolling deployments.
- Whether obsolete event codes can remain in the database.

Prevent unsupported records where appropriate.

Do not simply skip invalid events, as that may silently lose relevant changes.

Establish a safe recovery behavior if such a record is encountered.

## G3. Transaction visibility and late commits

Review the current transaction-visibility-based change-log mechanism.

Do not replace it with a simple maximum sequence cursor without proving equivalent correctness.

Verify:

- Transactions committing out of sequence.
- Long-running transactions.
- Concurrent cleanup.
- Transaction visibility calculations.
- Retry behavior after listener failure.
- Initial monitoring baseline.
- Repeated event processing.
- Missed-change recovery.
- Transaction ID handling.

Retain the current visibility-based design if it is correct.

## G4. Change-log cleanup

Investigate cleanup behavior under high write rates.

Review:

- Retention period.
- Cleanup batching.
- Cleanup throughput.
- Table and index growth.
- Autovacuum.
- Cleanup watermark updates.
- Multiple pods performing cleanup.
- Lock contention.
- Cleanup statement and lock timeouts.
- Failed cleanup recovery.

Determine whether cleanup can keep up with actual event generation.

Do not introduce partitioning, a dedicated cleanup service or leader election unless evidence establishes a need.

## G5. WAL and read-replica consistency

Review the database monitor and consistent-read mechanism end to end.

Verify that:

- Notifications establish an appropriate WAL requirement.
- Reads include the relevant committed changes.
- Old results do not overwrite newer results.
- Replica lag is handled correctly.
- Late commits are not ignored.
- WAL history changes are detected.
- Missed-change recovery invalidates all necessary results.
- Connection routing and PostgreSQL session behavior match the assumptions.

Investigate the actual PgBouncer or database proxy configuration where applicable.

Preserve the existing correctness guarantees while removing only demonstrably unnecessary complexity.

---

# Part H — Performance and capacity

## H1. End-to-end update latency

Measure or establish how to measure the complete update lifecycle:

1. Source update begins.
2. Source trigger executes.
3. Source transaction commits.
4. Durable synchronization work becomes visible.
5. Worker claims work.
6. Affected entities are discovered.
7. Flat rows are computed and written.
8. Change-log records commit.
9. Each pod discovers the relevant changes.
10. Relevant queries or entity versions refresh.
11. Updated results reach clients.

Do not treat the configured polling interval or synchronization interval as an end-to-end latency guarantee.

Report p50, p95, p99 and maximum durations where actual measurements exist.

## H2. Throughput and overload

Investigate the following scenarios:

- Frequent single-entity changes.
- Many updates affecting one eagle.
- Many related entities affecting one eagle.
- One source change affecting thousands of eagles.
- Sustained high update rates.
- Large queue backlog.
- Multiple simultaneously active workers.
- Failed rows mixed with healthy rows.
- Frequent membership changes.
- Worker or pod restarts.
- Database outages.
- Full source table replacement.

Measure:

- Incoming queue entries per second.
- Distinct affected entities per second.
- Successfully processed entities per second.
- Batch durations.
- Queue depth and oldest age.
- Failed-entry age.
- Advisory lock waiting.
- Source transaction latency.
- WAL generation.
- Database CPU and memory.
- Network transfers.
- Connection pool usage.

Establish whether the system drains work faster than it arrives under the expected production workload.

## H3. Production topology and degraded capacity

Evaluate the intended deployment:

- Four service pods.
- Approximately 1,000 concurrent users per pod.
- Up to ten boards per user.
- Up to approximately 40,000 open boards.
- Pod resources of approximately 200m CPU and 500 MiB RAM.
- Continued operation with only one surviving pod.

Investigate whether synchronization, change-log polling and query processing can maintain reasonable freshness within these constraints.

Review total database connection usage across all pools and pods, including Hasura and other database consumers.

Do not assume that additional workers improve throughput when the bottleneck is database locks, CPU, I/O or connection availability.

---

# Part I — Actual repository mapping and implementation quality

## I1. Complete SQL mapping

Map every standalone SQL dependency to the actual repository.

Include:

- Schemas.
- Tables.
- Columns.
- Types.
- Identifiers.
- Relationships.
- Array and JSONB structures.
- Status values.
- Derived calculations.
- Geographic fields.
- Query dependencies.
- Source table ownership and permissions.

Classify every mapping as:

- Exact match.
- Confirmed adaptation.
- Derived value.
- Not applicable.
- Unresolved.

Implement confirmed adaptations.

For unresolved mappings, explicitly provide the reference expectation, actual findings, affected functionality, evidence, reason for uncertainty and required manual decision.

Do not invent mappings.

## I2. Hasura YAML and metadata

Integrate all required Board table YAML definitions into the existing Hasura project.

Preserve unrelated metadata.

Investigate whether internal Board tables actually require Hasura tracking.

Do not unnecessarily expose synchronization queues, internal logs or maintenance tables through GraphQL permissions.

## I3. Code quality

Review every relevant SQL and TypeScript file for:

- Incorrect or misleading names.
- Unnecessary helpers.
- Duplicated logic.
- Long or unclear functions.
- Unnecessary SQL operations.
- Unnecessary configuration.
- Overly complicated error handling.
- Incorrect transaction boundaries.
- Inefficient queries.
- Unnecessary database round trips.
- Unclear ownership and responsibilities.

Prefer straightforward implementations and clear file boundaries.

Avoid custom mechanisms when PostgreSQL, Hasura, Knex or the existing application infrastructure already provides the necessary behavior.

---

# Part J — Required output and implementation process

## J1. Complete problem register

Create a complete issue register, including all issues described above and any additional issues discovered.

For every issue include:

- Stable identifier.
- Title.
- Severity.
- Current status.
- Confirmed bug, conditional risk, optimization or unresolved question.
- Exact files and functions.
- Evidence.
- Concrete scenario.
- User-visible or operational impact.
- Recommended solution.
- Alternative solutions.
- Required decisions.
- Implementation status.

Do not classify every theoretical risk as a production blocker.

Identify actual blockers separately from optional improvements.

## J2. Required decision register

Create a dedicated list of all questions that require a decision.

For each question provide:

- What must be decided.
- Why a decision is needed.
- Available options.
- Advantages and disadvantages.
- Correctness implications.
- Performance implications.
- Complexity.
- Recommended option.
- Whether implementation can continue independently.

Resolve routine implementation choices independently.

Only ask for decisions that materially affect architecture, business behavior, production safety or correctness.

## J3. Implementation stages

Organize the work in the following order:

### Stage 1 — Correctness

- Concurrent relationship discovery.
- Missing notifications.
- Source table replacement.
- Missing trigger detection.
- Initial deployment correctness.

### Stage 2 — Runtime synchronization stability

- Batch timeout recovery.
- Failed-entry starvation.
- Premature worker termination.
- Queue deletion correctness.
- Cross-worker contention.
- Advisory lock behavior.
- Source write interference.

### Stage 3 — Initialization and migrations

- Readable Hasura migration structure.
- Initialization correctness.
- Complete rollback.
- Actual schema mapping.
- Metadata integration.
- Initial build bottlenecks.

### Stage 4 — Performance and operational stability

- Queue throughput.
- Batch performance.
- Change-log polling.
- Cleanup.
- Database connections.
- Health reporting.
- End-to-end latency.
- Degraded operation.

Implement confirmed, noncontroversial fixes while respecting the existing architecture.

For significant architectural changes, provide the full investigation and recommended decision before implementation.

Do not stop the entire review because one issue requires a decision. Continue independent work.

## J4. Required deliverables

Provide separate, clearly organized Markdown documents containing:

1. Complete database architecture investigation.
2. Full issue register.
3. Complete relationship and notification matrix.
4. Complete actual-source mapping matrix.
5. Initialization architecture and phase-by-phase bottleneck analysis.
6. Synchronization and batch-processing investigation.
7. Change-log and WAL correctness investigation.
8. Required architecture decisions.
9. Complete migration and metadata inventory.
10. Production deployment and rollback instructions.
11. Performance measurements or explicit measurement plans.
12. Implementation summary.
13. Remaining unresolved issues.
14. Final production readiness assessment.

Every document must distinguish verified findings from assumptions and measurements from estimates.

## J5. Final completion criteria

The work is complete only when:

- Every described issue has been investigated and answered.
- Additional discovered issues are documented.
- Confirmed defects have an implemented fix or an explicit unresolved blocker.
- All required architecture decisions are clearly presented.
- Source changes cannot silently disappear under supported operating conditions.
- Synchronization failure and recovery behavior is clearly established.
- Initialization and rollback behavior are clearly established.
- Migrations are readable and complete.
- Actual repository mappings are correct or explicitly unresolved.
- Performance bottlenecks are identified using evidence.
- No unrelated architecture has been unnecessarily modified.

Do not claim production readiness solely because the SQL compiles, migrations apply, the queue is empty or health endpoints return success.

The final objective is an understandable, correct, efficient and stable Herd Board database infrastructure that reliably serves fresh data under realistic production conditions.