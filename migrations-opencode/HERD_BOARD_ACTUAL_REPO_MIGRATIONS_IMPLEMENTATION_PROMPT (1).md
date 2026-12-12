# Implement and complete the Herd Board Hasura migrations in the actual repository

## Objective and authority

Implement the full Herd Board database infrastructure through the actual
repository's existing Hasura migrations and metadata. Make the SQL easy to
read and review, and establish the correctness and operational behavior of
initialization and runtime updates. This is an implementation and evidence
task, not merely a proposal. Use the standalone branch
`board-work2-migration-review-updates` as the baseline. The accompanying
reviewable migration reference is a proposed organization and adaptation,
not verified actual-repository SQL. Do not switch to the coalescing branch.

The actual repository, source schema, real query behavior and actual deployment
mechanism are authoritative. Implement every confirmed mapping; clearly identify
any unresolved mismatch so we can adapt it manually. Do not silently change
business behavior, use synthetic schemas or invent substitutes. Keep unrelated
application code unchanged. Runtime changes required to close proven database
correctness gaps are in scope only when their mapping and behavior are established;
show them separately. Do not create a new migration framework, deploy to
production, implement new automated tests or undertake speculative refactors.

## Decisions already taken and facts already established

These come from the owner and from a review of the reference on PostgreSQL 14. Where any other text in these
materials conflicts with this section, this section wins. Do not reopen a decision; do report evidence from the
actual repository that contradicts one.

**Initial build**

1. `CLUSTER` is removed. It was not measured first. Rows are loaded in entity-id order.
2. The indexes on the flat table are created after the load, in the last migration (`board_finish_build`), which
   also runs the final validation and sets the ready marker. The indexes on the change log and the sync queue are
   created early, because those tables are written from the first trigger on.
3. The build does not truncate the change log. It advances the cleanup watermark, so a service that is already
   polling refetches everything.

**Source table replacement** (owner's description of production)

4. About once a month, replacement tables are built on the side and filled for about half an hour. The live tables
   are then dropped and the new ones take their names. The live tables are written to between replacements.
5. The replacement job can run SQL after the swap. It must run, outside a transaction:
   `CALL board.restore_after_source_replacement();`
   This puts the triggers back, restores the board-owned source index, recomputes every flat row and verifies the
   triggers. The service keeps running. Verify the job's role may execute it in the actual database.
6. No board view may depend on a source table. In the reference, `DROP TABLE` on the main source table failed
   because a health view selected from it; with `CASCADE` it would have dropped the view. The health view now reads
   through a function. Check the same for every board object in the actual repository.
7. Known and accepted for now: from the swap until the rebuild finishes, lists and search (flat table) can lag
   detail views (source tables read directly). New entities are missing from lists, removed ones still listed.
   How long depends on the rebuild time on real volumes, which must be measured before this is signed off.

**Concurrent relationship discovery**

8. The race is real and reproduced: two overlapping transactions change both ends of one relationship, each
   trigger misses the other's uncommitted row, and a flat row stays wrong with an empty queue.
9. A post-commit recheck of trigger lookups was built, verified, and then removed by the owner: it adds a write to
   every parent-table statement, and concurrent writers on related tables have not been shown to exist in
   production. **Do not implement post-commit discovery.** Instead measure whether the race occurs: run
   `board.count_stale_rows` between replacements and report what it finds. The rebuild after each replacement
   repairs any stale row.

**Scope of what was verified**

10. Everything in the reference was run on PostgreSQL 14 against a five-entity synthetic schema only: install,
    build, rollback and re-apply of all migrations, queue behaviour, and a simulated drop-and-recreate. Nothing was
    run against the actual schema, on real volumes, or through Hasura itself. No automated test was run.
11. The reference changes database function contracts that the service depends on. The required service changes
    are in `service/board-service-changes.patch` in the reference package; the database and the service must be
    deployed together.

## 1. Discover existing infrastructure and exact mappings

Inspect Hasura/CLI and PostgreSQL versions, schemas, source names, migration
history and conventions, role grants/ownership, PostGIS or other required
extensions, metadata structure and application order, migration transactions,
timeouts and existing deployment jobs. Locate real source table replication
and full-table replacement code. Trace the actual Board service queries,
version fetching, filters, selection, grouping, sorting, map/cards, queue
worker, change monitor, cleanup and WAL-consistency reads.

Map every referenced source table, field, ID namespace, key type, nullable/
default value, array/JSON structure, enum, relationship, status, geographic
coordinate, calculated expression, filter and entity dependency to its real
equivalent. Validate against source definitions and real behavior, not names.
Pay particular attention to old vs new relationship membership, duplicated
memberships, input ID equality/casts, nulls, ordering of arrays, source/entity
identifiers, and derived values. Compare the Board read model with original
actual source queries. Source table replacement must preserve correct data and
trigger/index behavior.

Produce a field-by-field mapping table: reference expression, actual expression,
file/path evidence, exact/adapted/derived/unresolved/not-applicable, behavior,
implementation and any remaining issue. Implement confirmed adaptations.
Unresolved cases must state the affected SQL/function/trigger/view, impact,
evidence, why unresolved, whether a deployment blocker and the precise decision
or manual mapping needed. Do not silently omit unresolved functionality.
Never mark incomplete migrations ready for production.

## 2. Organize and implement focused migrations

Use real Hasura migration timestamps, source name and conventions. Each folder
has an independently reviewable up.sql and down.sql. Use these logical boundaries,
adapt if the actual dependency order justifies it:

1. board_schema
2. board_tables (flat row, change log, synchronization queue, cleanup tracking)
3. board_indexes
4. board_source_indexes
5. board_row_sync (shared computation, write/no-op guard, runtime serialization)
6. board_sync_queue (dispatch, durable queue, worker operations)
7. board_source_trigger_functions (split further by source group if substantial)
8. board_trigger_installation
9. board_maintenance (runtime rebuild, retention cleanup, consistency repair)
10. board_health
11. board_initial_build (population and mandatory readiness validation)

Avoid a giant concatenated SQL file or a migration per trivial statement.
Use precise, understandable names, cohesive routines and small readable SQL
sections. Preserve actual existing source metadata and migration history. Do
not modify applied migration versions. Treat this as fresh installation only
where verified; define a forward migration for an already installed environment.

Implement all required tables, types, defaults, constraints, indexes, functions,
procedures, views, trigger functions and trigger attachments. Match actual source
ownership and roles. Reuse existing valid equivalent source indexes; verify
GIN/GiST/B-tree operator classes, predicates and index column order. Never drop
source-owned indexes, create synthetic source data or replace unrelated metadata.
Apply normal transactional Hasura migrations; do not globally disable transactions.

Each migration is atomic independently, not the full series. Provide a reverse
dependency-ordered rollback for only the applied Board versions, with existing
Hasura migration/metadata mechanisms. A failed migration stops deployment.
Prior versions remain applied until explicitly rolled back. Use appropriate
down.sql for every version, with no broad CASCADE and no deletion of source
data. Verify ownership and avoid overriding unrelated trigger names.

## 3. Initialization must be separately reviewable

Create an explicit final initialization migration with sections for preconditions,
pagination, shared computation, row writes, indexes/statistics/layout, validation,
and final log handling. Describe the precise sequence from an empty Board to
ready service, including when source writers and all consumers/workers are paused,
when triggers are attached, which source tables are locked, when writes can
resume, and what guarantees source data cannot change unnoticed.

Investigate the current reference implementation, which computes 500 eagles
per page. Reuse actual synchronization computation; do not duplicate business
logic. Preserve deterministic keyset pagination using the actual unique key and
same sort/comparison semantics. Check that every source row is covered exactly
once, including empty databases, final short batches, inserts or deletes during
initialization and source replacement. Ensure failed initialization cannot
leave ready service with a partial Board.

A normal Hasura migration cannot run the existing committing rebuild procedure
inside its transaction. A computational loop in one transaction is not a stream
of committed batches. The reference extracts the actual row-writing computation
from the runtime per-eagle advisory-lock wrapper because transaction-level locks
would otherwise accumulate across all initial rows. Verify the actual lock
pool behavior, scope, isolation, privileges and caller restrictions. Use a shared
write path without per-eagle locks only when initialization has provably
excluded all concurrent source and Board writes; keep runtime serialization.
Never bypass runtime locks for ordinary workers or triggers. Verify the actual
source lock set covers every dependency, and address trigger-installation gaps
between separate migrations.

Keep the normal runtime rebuild semantics separate. Do not add a separate
manual psql initialization procedure. If actual data/locking/WAL/timeouts make
transactional initialization infeasible, establish evidence and explain the
tradeoff, including non-transactional Hasura compatibility and partial rollback
before adopting an alternative. No silent partial installation.

Validate source/flat completeness, exact trigger inventory and definitions,
required valid indexes, queue and failure status, direct and derived values.
All mandatory failures must raise exceptions. A second full recomputation can
approximately double initial work; establish whether it is justified, which
independent business-value comparisons are needed, and what can be checked
more efficiently without losing correctness. CLUSTER is already removed and the
secondary indexes are already built after population (see the decisions above);
measure the result, do not reintroduce either without evidence.

Clear only initial-build notifications after confirming no consumers are active,
no preexisting log/queue progress exists, and source writes are blocked. Never
truncate the live change log or silently discard unprocessed work.

## 4. Initial build bottlenecks: produce evidence, not descriptions

Trace and review every phase and query of startup and initial population. For
each phase report SQL/function/file, inputs and output, relevant cardinality,
transaction boundaries, locks, indexes used, potential I/O/WAL/temp cost and
actual measured duration if available. Investigate:

- Keyset page selection and index usage.
- Reverse membership joins (wolf/plan prey and elephant membership).
- JSON/array expansion, duplicate fan-out, sort/distinct aggregates, joins,
  correlated policy/score queries and geography work.
- Flat row write/no-op guard, secondary index maintenance and log insertion.
- Batch size 500: real rows vs IDs, cost distribution, slowest batches, throughput,
  behavior of a large relationship fan-out, lock duration and timeout exposure.
- Transaction-level locks accumulating across initialization; max_locks_per_transaction,
  actual lock counts, advisory lock use and concurrency exclusion.
- Regular versus concurrent index creation, source-table DML locks, index
  validity/ownership and actual Hasura support for non-transactional migrations.
- CLUSTER, ANALYZE, validation pass, timeouts (Hasura/proxy/database) and
  operational rollback costs.
- Compare indexes before vs after loading where possible without correctness loss.

Produce a timing table with phase names, row/batch counts, p50/p95/p99/max batch
duration where available, elapsed time, rows/sec, CPU, I/O, WAL, temp disk,
ALWAYS trigger status, and lock waits. Identify the dominant bottlenecks with
evidence and recommend specific changes; distinguish proven causes from
suspicions. Use actual available metrics/catalog evidence, existing logs, and
representative plans. Use read-only EXPLAIN for production inspection;
EXPLAIN ANALYZE executes statements and is only for an authorized disposable/
integration database if it writes. No new automated test implementation.
Do not claim a measurement when not performed. Provide commands and a
measurement plan for missing environment access.

## 5. Runtime correctness: prove updates cannot be missed or silently lost

Trace each actual source table's INSERT/UPDATE/DELETE and full replacement
through old/new keys, affected entity discovery, sync/queue, flat write,
change log, cleanup, each pod's monitor, dependency matching, version and
WAL consistency, and board/client refresh. Provide a per-source mapping
matrix and identify what fields cause which updates: membership, entity-data,
filter options, sort/group/count/map and flat row. Review null/duplicate
membership arrays, relationships added/removed/reassigned, primary key
changes, no-op updates and entity-document-only changes. Never assume that
one board notification covers unrelated consumers.

Known issue in the reference: affected-ID discovery inside the source transaction
can miss a concurrent relationship. One transaction inserts an eagle with
featherCode 102; another adds 102 to a wolf/plan's prey IDs. Each can miss the
other's uncommitted write. Both commit without necessarily queuing a repair.
Advisory locks only protect already-discovered IDs. Moving the same discovered
ID to an async queue is not a fix. Establish actual relationship conditions and
whether related tables are written concurrently in production. Per the decisions
above, do not implement post-commit discovery; measure the race and report it.
Keep old/new source keys so removals are not lost. Verify durable event insertion in the source transaction, visibility
after commit, claim/processing/deletion only after success and replay-safe
behavior. Preserve append-only semantics unless a separately approved change
is required; do not switch to coalescing by default.

Investigate source replacement (independent rebuilt tables switched into place)
and TRUNCATE. No trigger attachment silently follows a new table identity.
Verify actual source index and trigger transfer/reinstallation, swap boundary,
reconciliation for missing/removed/changed entities, source writer coordination,
reader consistency and required invalidation. Implement verified adaptations at
the real mechanism; otherwise explicitly mark as unresolved deployment blocker.

Prove correctness for simultaneous updates to the same eagle and to many
related entities. Examine source lock order, per-ID advisory lock acquisition
and global multi-statement transaction lock order, deadlock/fallback behavior,
read isolation and stale values. Review deterministic no-op comparisons and
ensure final flat contents are the latest committed actual source values.
Examine durable queue transaction atomicity, failure fallback, duplicate
rows for hot keys, worker claim with SKIP LOCKED, deletion by claimed IDs,
new rows arriving while processing, retry starvation, slow/poison rows,
statement cancellation, worker crash/pod restart, four-worker concurrency
and one surviving pod. Never remove queue work on failure. An empty queue
does not prove no missed discovery; include actual row reconciliation evidence.

Trace change-log visibility ordering across late commits, cleanup and retention,
initial baseline, missed-change recovery, active query/observed entity
invalidation, replica lag and WAL consistency. Demonstrate no late-commit
skips or silent changes purged before notification; distinguish proven recovery
from unsupported assumptions. Identify all notifications that must survive
even when no flat row changed.

## 6. Runtime latency and batching review

Inspect the actual configuration and algorithm; reference values as starting
points only: inline threshold 200, queue batch 500 rows, max 20 full batches
before stats, 5s wait after short/error batch, 600s sync statement timeout,
250ms change polling, 5s monitor statement timeout, 300s queue age health
threshold, 30s statistics age threshold. Explain why these are not freshness
guarantees. Check whether duplicates reduce distinct entities per batch,
short successes cause sleeps despite backlog, failed work starves under
fresh work, and whether long batches/lock waits prevent fair progress.

Trace source commit -> durable queue/event visibility -> claim -> flat commit
-> monitor poll -> query refresh -> client update. Determine normal, burst
and degraded latency in actual available evidence; do not invent SLAs.
Report p50/p95/p99/max commit-to-flat and commit-to-visible latency, queue
arrival/drain rates in rows and distinct IDs, depth, oldest age/failure age,
lock wait, timeout counts, batch duration, poll duration, CPU, WAL and
connection pool pressure. Measure when possible with existing instrumentation
and authorized integration data. Consider ordinary updates, many changes for
one entity, fan-out over 200, queue >500, multiple full iterations, sustained
arrival over drain capacity, failed row mixed with fresh work, source-table
swap, late commits, worker unavailable, pod restart and one of four pods.
No test suites in this task. If evidence is unavailable, provide explicit
manual verification instructions, assumptions and remaining risk.

Recommend minimal verified changes to ensure freshness, correctness and fair
progress. Prefer simpler and efficient implementations over speculative
limits/guards; avoid defaulting to long sleeps or huge batches to hide
problems. Define how the team can detect and diagnose lag (runtime health,
queue age, errors, missing rows, stale data). Any change to debounce, queue
architecture, batching policy or business behavior must be justified by
evidence and clearly identified. Runtime freshness is a requirement, not
a statement that every update must emit a separate client event.

## 7. Metadata, deployment and final deliverables

Merge required per-table YAMLs and includes into existing Hasura metadata;
preserve other tables, relationships, permissions, source settings and
configuration. Determine if internal tables genuinely require tracking.
Do not expose internal tables unnecessarily. No replacement of whole metadata.

Provide actual migration/metadata files, exact dependency order and existing
Hasura deploy commands (no manual SQL initialization); preconditions, rollout
and reverse rollback steps. Stop and surface failure; account for schema,
migration history and separate metadata. Do not run shared/prod deployment.

Provide separate Markdown deliverables:
- File-by-file migration inventory: responsibilities, dependencies, up/down.
- Exact source mapping matrix.
- Unresolved manual adaptations with impact and precise requested decisions.
- Initial-build walk-through, phase-by-phase timings or measurement plan,
  bottleneck evidence and rationale for changes.
- Runtime update correctness matrix, latency/batch evidence and risk closure.
- Deployment/rollback runbook and readiness verdict.
- Files changed, behavior preserved, intentional differences, and verification
  performed vs not performed.

Complete all confirmed implementation work rather than stopping at a proposal.
Only genuinely unresolved cases may remain. Never present unexecuted SQL,
unmeasured performance, or unresolved update-loss paths as production verified.
