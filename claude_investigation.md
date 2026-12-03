HERD BOARD — CHANGE DETECTION AND ASYNCHRONOUS PROCESSING
Architecture investigation only | Synchronous triggers, lightweight triggers, CDC and Kafka

1. PURPOSE

Investigate whether the current PostgreSQL change-detection and derived-data architecture should remain synchronous, move to lightweight transactional triggers and asynchronous processing, adopt WAL-based change capture, or use another simpler architecture.

The goal is to minimize impact on the source writers and unnecessary database work while preserving the required correctness, freshness, recovery and maintainability of a generic synthetic read-model application. Future-proof means a sustainable architecture with justified dependencies, not automatically the most distributed or sophisticated design.

Do not begin with the assumption that triggers are bad, Kafka is needed, CDC is always cheaper, or the existing architecture must be replaced. Retaining the current implementation is a valid recommendation if the evidence supports it.

This is a separate architectural investigation. It does not supersede the previously approved Batch 4 corrections, Batch 5 production integration work, or accepted catalog decisions. Treat the current checkout as the baseline. Do not reopen unrelated architectural decisions.

2. SCOPE AND AUTHORIZATION

- Work exclusively with the authorized synthetic Herd repository and neutral PostgreSQL examples. Use Herd names or generic terminology only.
- No original names, source mapping dictionaries, private screenshots, actual application data, confidential source excerpts, real infrastructure details, actual environment access, or production configuration changes.
- This is static investigation only. Inspect source files and public technical documentation. No code changes, migrations, test creation or execution, benchmarks, database execution, Kafka setup, Docker startup, deployment, commits or pushes.
- Do not disable or replace any trigger, queue, lock, change-log mechanism, or consistency guard during this phase.
- No new tracked documents, investigation prompts, private evidence or reports. Return findings in the response or a private file outside the tracked checkout.
- Do not invent external infrastructure, replication-library capabilities or integration contracts. Mark missing information explicitly. If an investigation is outside your permitted scope, identify the limitation and continue the independently permitted generic analysis.
- Existing performance results, where supplied as approved synthetic measurements, can be cited with their conditions. Do not represent predicted speedups or theoretical estimates as measurements.
- No architectural implementation is approved by this prompt. Present genuine decisions and wait for separate implementation authorization.

3. BASELINE: READ THE CODE, NOT ONLY PREVIOUS REPORTS

Inspect the current checkout and identify its revision if available. The latest reviewed baseline previously contained the following local files; use current names and paths if they have changed:
  db/board/10-board-tables.sql
  db/board/11-board-row-sync.sql
  db/board/12-board-source-triggers.sql
  db/board/13-board-maintenance.sql
  db/board/14-board-source-indexes.sql
  db/board/20-board-initial-build.sql
  db/board/99-board-uninstall.sql
  db/install-sequence.json
  Relevant local database connection, change-monitor and synchronization-worker modules.

Inspect source definitions, installation dependencies, and general persistence interfaces as necessary. Record the evidence for each claim using synthetic file paths and line references. Where a file or behavior no longer exists, say so rather than assuming the previous report is current.

Expected conceptual baseline to verify, not a substitute for inspection:
- Source-write transactions can invoke inline synchronization through triggers.
- Some work is deferred into a PostgreSQL queue.
- Derived data and related history entries can be written together.
- A rebuild calls synchronization directly and does not inherently require a source trigger to fire.
- The service consumes change history and processes pending work.
- Unchanged derived rows should not be unnecessarily rewritten.

Do not conflate the pending-work queue with the notification history consumed by readers. Determine their distinct responsibilities and which components own each. Identify whether each operation belongs to the writer transaction, an independent transaction, or a reader process.

4. WORKSTREAM A — UNDERSTAND THE CURRENT ARCHITECTURE

Explain the current mechanism from beginning to end in plain language and in a transaction-boundary diagram.

Separate the responsibilities of change detection, determining work, calculation, persistence, reader invalidation, and recovery. Identify which responsibilities happen synchronously and which already happen asynchronously. Identify whether batching occurs in the writer, the worker, or both. Distinguish normal single-row writes, bulk statements, deferred work, and rebuilds at the architectural level.

For each category, state:
  - What initiates the work?
  - Which transaction owns it?
  - What work must the original writer wait for?
  - What persists when the transaction commits or rolls back?
  - Which components depend on it?
  - What happens if the downstream processor is unavailable?
  - Which costs are unavoidable, and which are potentially redundant?

Evaluate the existing mechanism fairly. Its advantages include local transaction boundaries, lack of a separate broker, and possible immediate consistency for synchronous work. Its disadvantages may include source-write amplification, lock duration, duplicated calculations and coupling. Do not claim these disadvantages are material without evidence.

Explain that a slow rebuild alone does not demonstrate that source triggers are expensive, because the rebuild may call the same calculation directly. Separate the performance of the calculation itself from the performance impact of invoking it during normal writes.

5. WORKSTREAM B — DEFINE WHAT A LIGHTWEIGHT TRIGGER ACTUALLY MEANS

Evaluate the generic approach of limiting a trigger to recording a small durable change event in the writer transaction, with expensive processing occurring independently after commit.

Explain the difference between:
  - A trigger that performs the entire calculation.
  - A trigger that discovers work and records it.
  - A trigger that only captures the fact of a change.
  - A notification that merely wakes a processor, versus durable persisted work.

Compare the boundaries rather than treating all triggers as equally expensive. A lightweight trigger still has execution, write, index, WAL and contention costs. It does not make asynchronous processing free. Consider the relative trade-offs of row-level and statement-level event recording and the implications of bulk changes, without proposing unverified application-specific trigger logic.

Assess at an architectural level whether the existing queue could provide the required durability without introducing a second queue, broker or coordinator. Do not assume it is suitable merely because it exists. Explain the difference between a queue of pending work and a stream of source changes. Discuss whether a new persistent structure would be justified, but do not design or implement it yet.

Explain how consolidation of repeated work might reduce computation in some read-model applications, and what evidence would be needed to justify it. Not every event may be safely discarded or combined. Do not claim a reduction in total computation unless the applicable semantics and measured workload support it.

6. WORKSTREAM C — WAL-BASED CDC

Explain PostgreSQL logical decoding and Change Data Capture (CDC), including how it differs from physical replication and ordinary WAL-position consistency checks. Explain the distinct roles of logical publications, replication slots, connector offsets and downstream consumers. Use documentation for the PostgreSQL version established by the local environment; verify version-dependent capabilities rather than assuming current-version features exist.

Compare native logical decoding and a maintained connector such as Debezium. Discuss whether a broker is required by the chosen implementation; CDC and Kafka are not synonymous.

Evaluate the generic operational trade-offs:
  - Required database privileges, configuration and organizational ownership.
  - Capture of committed changes and handling of aborted transactions.
  - Availability of prior values and deletes, and replica-identity trade-offs.
  - Ordering and transaction-boundary information.
  - Duplicate delivery and offset recovery.
  - Initial snapshot and ongoing event-stream coordination.
  - Consumer outages, slot retention, WAL growth and disk pressure.
  - Database failover and connector recovery, with explicit version limitations.
  - Schema changes and compatibility of event payloads.
  - Monitoring, security, access control and data minimization.

Do not treat CDC as a database-calculation engine. It detects and delivers changes; read-model computation remains a separate responsibility. Do not claim exactly-once behavior across a broker and an external database simply because a connector or broker advertises exactly-once features.

7. WORKSTREAM D — KAFKA AND EXISTING EVENT INFRASTRUCTURE

Evaluate Kafka as a delivery and retention technology, separately from change detection.

Compare these generic alternatives:
  A. PostgreSQL-native durable queue without Kafka.
  B. Lightweight transactional outbox plus a relay or connector and Kafka.
  C. Logical decoding/CDC plus Kafka.
  D. Existing reliable writer-generated events plus Kafka, if independently verified to exist.
  E. Logical decoding with an independent consumer and no Kafka, if supported by the selected architecture.

Explain the value of retained events, independent consumers, backpressure, partitioned processing and replay. Also explain broker operations, connector lifecycle, duplicate delivery, partition-scoped ordering, retention limits, monitoring, operational ownership and security.

If existing writers publish events, assess the generic dual-write problem: publishing a message and committing a database transaction are separate actions unless coordinated by a proven mechanism. A post-write callback is not automatically durable or transaction-consistent. Treat existing writer event availability as unknown unless verified by an authorized owner.

Do not introduce a separate service or broker just because the pattern is fashionable. Compare the incremental operational cost when such infrastructure already exists versus when the application would have to own it from scratch.

8. WORKSTREAM E — OTHER ALTERNATIVES AND THE BASELINE

Compare all meaningful options on the same assumptions:
  1. Retain current synchronous/deferred hybrid unchanged.
  2. Retain current architecture and address independently demonstrated calculation costs separately.
  3. Lightweight transactional triggers with asynchronous PostgreSQL-native processing.
  4. Existing reliable change events, without additional application-specific triggers.
  5. PostgreSQL logical decoding without a broker, if a maintained consumer supports it.
  6. CDC plus Kafka.
  7. Transactional outbox plus Kafka.
  8. Source polling, including its delete and visibility limitations.
  9. Periodic refresh of a derived view, including recomputation and locking costs.
 10. Direct reads from source relations as a conceptual baseline, without assuming removal of an established read model is desirable.

Do not reopen the separately accepted catalog materialized-view decision. A general comparison with periodic refresh is not authorization to replace that catalog or change its current grouping behavior.

For each option, explain what remains, what changes, what can potentially be removed, and what additional dependencies are introduced. Reject alternatives that have no credible correctness or operational story. Include the case where no architectural change is justified.

9. WORKSTREAM F — CORRECTNESS, FRESHNESS AND RECOVERY CRITERIA

Use generic synthetic examples to compare guarantees. Do not reconstruct private application relationships or rules.

Distinguish:
  - Source commit visibility versus derived-data visibility.
  - A successfully recorded event versus successfully processed work.
  - Immediate transactional consistency versus eventual consistency.
  - Durable delivery versus transient notification.
  - An event offset or WAL position versus evidence that the derived result is current.
  - An empty queue at one moment versus proof of initialization or overall consistency.

For each option, identify the architectural implications of ordinary writes, rollback, repeated delivery, concurrent changes, worker interruption, restart, database outage, processing lag, initialization, rebuild and recovery. Explain which responsibilities the database guarantees directly and which require an application-level contract. If guarantees depend on unknown external semantics, mark the option conditional. Do not claim that merely changing transport fixes concurrency correctness.

The user values freshness. Do not substitute a periodically stale read model without explicitly identifying the trade-off. Do not choose arbitrary polling intervals, queue limits, freshness targets or additional retry mechanisms without an agreed requirement. Explain how freshness would be defined and measured later, from a committed source change to a visible derived result. No new thresholds are approved in this investigation.

Preserve approved behavior and existing consistency safeguards unless a specific replacement is later approved. Do not remove durable work, suppress necessary change history, or weaken recovery simply to reduce overhead.

10. WORKSTREAM G — PERFORMANCE AND TOTAL COST OF OWNERSHIP

Distinguish at least five cost dimensions:
  - Source transaction latency and lock duration.
  - Total database CPU, I/O and WAL work.
  - Downstream processing throughput and accumulated work.
  - Read-model freshness and recovery lag.
  - Infrastructure ownership and operational effort.

Explain why moving work out of a transaction can improve writer latency without reducing total work. Explain why batching and consolidation may or may not reduce work depending on actual change patterns. A faster delivery system cannot make an intrinsically expensive SQL calculation cheaper.

For each option identify the potential benefits, costs moved elsewhere, new costs, important assumptions, and evidence needed to establish an actual improvement. Discuss the consequences of bursty workload, prolonged outages and additional consumers at the conceptual level. Do not produce speculative production sizing, throughput promises or speedup claims.

Keep the rebuild investigation separate. Its execution plans, calculation cost, write cost and notification cost must be established independently. Changing the capture mechanism must not be presented as resolving slow rebuilds without supporting evidence.

11. WORKSTREAM H — SIMPLICITY, MIGRATION AND FUTURE-PROOFING

The preferred architecture should not require unnecessary abstraction, a generic event framework, a second durable queue, a new service, or Kafka merely to satisfy a hypothetical future requirement.

Evaluate how well each option separates detection, delivery and processing without building an elaborate abstraction layer in advance. Explain whether the architecture can evolve if an approved managed CDC platform later becomes available. Discuss migration prerequisites and rollback at a high level, including avoiding gaps in change capture, overlapping mechanisms, duplicate processing, and ownership of initialization. No actual rollout steps, SQL migrations, connector configuration or implementation code are requested now.

Distinguish a migration that is easy to implement from one that is safe to operate. Include operational responsibilities for database owners, service owners and platform owners. Identify any external integration that must be confirmed later and describe it generically, without inventing proprietary APIs or interfaces.

12. DECISION FRAMEWORK

First apply hard acceptance criteria, then compare cost. An option that cannot establish required correctness, recovery, security or freshness must not win merely because it appears faster.

Create a side-by-side comparison with these columns:
  Option | Source-writer coupling | Total processing cost | Freshness model | Durability/recovery | Infrastructure dependencies | Operational complexity | Evidence confidence | Main unresolved risk | Recommendation

Use qualitative assessments with explanations. Avoid arbitrary weighted scoring or numerical precision unsupported by evidence. Mark conditional recommendations clearly, especially those that assume existing Kafka or CDC infrastructure.

Present your preferred option under at least these conditions:
  - PostgreSQL alone is available and the application owns its own infrastructure.
  - A supported organizational CDC/Kafka platform is already available.
  - Immediate transactional consistency is required.
  - Some asynchronous delay is acceptable.
  - The main measured problem is expensive SQL, not source-writer overhead.

There need not be one universal winner. Explain what new evidence would change your recommendation. If the current hybrid remains the best option, say so explicitly.

13. REQUIRED DELIVERABLES

Return one coherent report, not multiple overlapping investigations. Include:

A. Executive recommendation in plain language, including what is and is not established.
B. Current architecture diagram with transaction boundaries and evidence references.
C. Explanation of each alternative, including what the database, processor and delivery infrastructure each do.
D. Side-by-side decision matrix using the criteria in Section 12.
E. Correctness, freshness, failure and recovery comparison at the generic architectural level.
F. Cost comparison distinguishing source latency, total work and operational burden.
G. List of changes that would be required in principle if each shortlisted alternative were later approved, and what existing infrastructure could remain.
H. Missing evidence and concise questions for authorized infrastructure owners, especially whether supported CDC/Kafka or transaction-consistent writer events already exist.
I. A future validation plan describing which measurements and correctness scenarios would be required before committing to a replacement. This is a plan only; do not create or execute tests or benchmarks now.
J. A short list of genuine decisions for the user, with a recommended choice and reason for each.

For each factual claim, identify whether it is verified from the current synthetic repository, established in public documentation, inferred, proposed, or unknown. Keep these categories distinct. Include public documentation references for version-sensitive PostgreSQL, Debezium and Kafka claims. Do not fabricate evidence or completion status.

14. COMPLETION CRITERIA

The investigation is complete when the existing approach has been fairly explained, every meaningful alternative has been evaluated under comparable assumptions, the trade-offs are clear, missing evidence is explicit, and the user can make an informed decision without being forced into a new architecture.

Do not finish with a generic recommendation to use Kafka or CDC. Do not make an implementation change. Do not run tests, benchmarks or database experiments. Do not access or reproduce private original-source material.

Return the architectural recommendation, evidence, unresolved questions and decisions for approval. Leave the current implementation unchanged.
