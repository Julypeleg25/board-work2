# OpenCode — Herd Board database implementation and verification

You are working in the actual Herd Board repository, not the standalone synthetic reference repository.

## 1. Read the supplied materials

The `herd-board-reference/` directory contains:

- The extracted contents of `herd-board-reviewable-migrations.zip` — reference SQL migrations, triggers, functions, indexes and Hasura metadata.
- `DECISIONS.md` — decisions the owner has already taken and facts about production. It overrides everything else here, including this file.
- `HERD_BOARD_ACTUAL_REPO_MIGRATIONS_IMPLEMENTATION_PROMPT.md` — full implementation requirements.
- `HERD_BOARD_DB_MIGRATIONS_FULL_VERIFICATION_RUNBOOK.md` — complete verification, correction, testing and measurement requirements.

Read `DECISIONS.md` first, then both Markdown files and all relevant reference SQL/YAML completely. Locate the existing repository instructions, Hasura configuration, migration history, source schema definitions and application consumers. If a supplied file is absent, identify it explicitly; continue independent work where possible. Do not treat the reference as authoritative evidence of the production schema.

## 2. Investigate the actual repository first

Establish and document the exact actual mapping for every relevant:

- Schema, table, column, type, nullability, default and constraint.
- Relationship, cardinality, identifier namespace, join predicate, array and JSON structure.
- Index, supported operator, query plan and expected write cost.
- Business rule, entity field, filter, grouping, sort, count, map and detail query.
- Source replication and full-table replacement operation.
- Hasura metadata, tracked tables, relationships and permissions.
- Trigger, function, affected-ID discovery, queue, change-log and service dependency.

Trace every reference flat column to authoritative actual source definitions and original query behavior. Verify direct-source dependencies as well. Correct confirmed defects in original behavior rather than blindly preserving them. Record genuine ambiguities with actual evidence and the required manual decision. Never guess a mapping or silently omit functionality.

## 3. Implement all confirmed corrections

Integrate the complete database implementation into the repository's existing Hasura migration and metadata infrastructure. Adapt all SQL and YAML to actual names, types, relationships and conventions. Keep separate, readable migrations with coherent responsibilities. Do not rewrite already applied migration history, introduce a parallel migration framework, or modify unrelated source-owned objects without justification.

Correct all confirmed problems in schemas, tables, columns, relationships, joins, mappings, types, constraints, indexes, functions, triggers, initialization, synchronization, notification coverage and relevant runtime consumers.

Pay particular attention to durable queue work, safe acknowledgment, batch failure and retry behavior, duplicate work, source table replacement and missed-change recovery. For concurrency-sensitive relationship discovery, follow `DECISIONS.md`: measure whether it occurs, do not build post-commit discovery. Preserve approved architectural behavior where correct. Favor simplicity, freshness and measured efficiency rather than unnecessary infrastructure or defensive complexity.

Validate initial installation and failure rollback using the actual Hasura deployment mechanism. Preserve the requirement for rollbackable initial installation; do not introduce nontransactional concurrent indexes without an explicitly justified and approved change.

## 4. Verify and measure

Follow the entire verification runbook. Create reusable, readable checks and tests using the existing repository infrastructure, organized separately from migration SQL. Adapt every example to the actual schema; do not leave synthetic identifiers in the production implementation.

Establish independent expected results from actual source data and business rules. Do not use the same synchronization function as the sole correctness oracle.

Measure and test:
- Initial install, each migration and rebuild stage, locks, batch timing, indexes and source write cost.
- All trigger operations and relevant field changes, old/new relationship membership and rollback.
- Deterministic concurrent transactions and many simultaneous updates to one entity.
- Queue durability, throughput, latency, failures, starvation, retries and recovery.
- Full independent source-table replacements, trigger attachment and reconciliation.
- Change-log completeness, late commits, cleanup, missed-change recovery and replica consistency.
- Correctness of all Board flat fields, selection, grouping, filtering, sorting, counts, options, map and entity details.
- End-to-end freshness, query plans, resource use, connection budget, load capacity and degraded operation.

Run mutating tests and load scenarios only in authorized disposable or integration environments. Never apply migrations or inject test data into production without explicit authorization. Use safe read-only production diagnostics only with appropriate approval. Do not claim unexecuted checks passed. Clearly distinguish measured results, static evidence, hypotheses and blocked tests.

## 5. Deliver evidence and a release verdict

Maintain a persistent review and implementation report containing:

- Complete source-to-Board mapping, relationship, type and dependency matrix.
- Migration inventory and actual installation/rollback procedure.
- Trigger coverage and notification matrix.
- Index decisions with query plans and measurements.
- Confirmed defects and exact implemented corrections, with before/after evidence.
- Test results, reproduction commands, datasets and performance results.
- Remaining unresolved mappings, required manual decisions and blockers.
- Production readiness GO/HOLD verdict against the runbook criteria.

Make the implementation reviewable file by file. Explain how initialization works, identify the exact bottlenecks, and prove that committed final-state updates are not missing or silently lost and that delays remain within agreed limits.

Do not stop after producing a plan or listing issues. Implement all confirmed corrections within authorized scope and verify them. Continue all independent work if a genuine unknown requires a manual decision. Never declare production readiness without sufficient evidence.
