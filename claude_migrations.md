



HERD — SQL AND HASURA MIGRATION SAFETY REVIEW

PURPOSE AND SCOPE

Perform a static review of the migration packaging and general database safety issues recorded below. This review does not authorize generation or deployment of application-specific migrations for the underlying operational system. Do not reconstruct source relationships, trigger calculations, access policies, or synchronization logic for that system. Keep the review separate from application implementation.

Use Herd terminology only. Do not reproduce original identifiers, infrastructure addresses, record values, credentials, screenshots, private alias dictionaries, or source excerpts. Do not reverse anonymization. Keep the working report private.

INPUT AND PROVENANCE

The inspected archive is board-work2-hornet-catalog-view-and-build-fixes (1).zip. It contains 15 core SQL files under db/init and db/board, plus separate verification and seed files. It has no Hasura migration up.sql/down.sql pairs or Hasura metadata YAML. The YAML files present in the archive relate to load-testing infrastructure, not Hasura metadata. This finding concerns this archive only, not the actual installed system.

The photographed structural report distinguishes declarations inspected in a repository from live catalog verification. It explicitly records that no live catalog was accessed during that review. Do not represent historical measurements, reconstructed definitions, or placeholders as installed schema facts. Do not treat the report as approval to restore previously removed objects. A local comparison manifest is not an independently verified external specification.

EXACT STATIC PACKAGING EVIDENCE

Paths and line numbers below refer to the inspected archive, not an assumed current branch. Recheck the source if a later archive is supplied.

E01 — db/board/20-board-initial-build.sql, lines 2, 4, 5, 7: psql client commands / result handling are present. Lines 12 and 14 contain TRUNCATE and CLUSTER respectively. These are not evidence that ordinary versioned migration execution is safe. Classify this file separately from declarative DDL and flag destructive and exclusive-lock operations for review.

E02 — db/board/99-board-uninstall.sql, lines 12, 17, 23, 28, 33: psql result-execution commands. Line 14 contains concurrent index DDL. This is not an ordinary portable rollback migration. Flag dynamic deletion and ownership ambiguity. Do not execute it.

E03 — db/board/14-board-source-indexes.sql, line 37: concurrent index DDL is present. Distinguish SQL defining a routine or constructing a command from actual invocation. PostgreSQL does not permit CREATE INDEX CONCURRENTLY inside a transaction block. Verify the execution context rather than asserting that the entire file necessarily fails.

E04 — db/board/11-board-row-sync.sql, lines 302 and 318, and db/board/13-board-maintenance.sql, line 75: transaction-control statements are present. A procedure definition containing transaction control is not the same as calling that procedure from a transaction block. Record the distinction. Do not execute these routines.

E05 — db/checks/board-deployment-gate.sql, line 2: psql result handling. db/checks/catalog-manifest.sql, lines 2–6: psql variable and conditional commands. These are operator/client scripts, not automatically portable migration SQL. A report returning false is not, by itself, an unsuccessful process exit status.

E06 — db/init/00-extensions.sql through db/init/06-component-membership.sql: the standalone environment's source initialization is present. These definitions do not prove the authoritative deployed schema. Do not copy or translate these into an operational migration on the basis of the archive alone.

E07 — Hasura migration and metadata files are missing from the archive. Do not confuse their absence in the standalone archive with their absence in an external application. The deployed Hasura version, metadata format, permissions, roles, source configuration and migration execution mode are not established by the archive.

GENERAL REVIEW REQUIREMENTS

1. Classify the SQL files as declarative DDL, routine definitions, operator scripts, diagnostics, fixture setup, optional maintenance, or rollback tooling. Identify overlapping responsibilities. Record portability concerns without generating application-specific corrections.
2. Identify psql-only constructs and explain the distinction between SQL understood by the server and commands handled by a client. Distinguish commands embedded in quoted strings or routine definitions from commands actually executed.
3. Identify transaction restrictions, lock risks, destructive actions and rollback limitations. Do not infer that an operation is safe solely because it is transactional or has IF EXISTS.
4. Identify where a static finding cannot establish runtime behavior, ownership, installed state, or privileges. Separate a verified code fact from a proposed general best practice.
5. Record missing Hasura metadata evidence. Discuss the general distinction between migration SQL and metadata, including source configuration, tracked objects, relationships, permissions, and metadata consistency, without specifying application-specific tracking, relationship or permission definitions.
6. Flag the confidentiality risk of tracked investigation documents and original-source evidence. Do not publish them or rewrite remote history.
7. Preserve the distinction between fresh installation, upgrade, initialization and rollback. Do not claim successful installation or compatibility without independently obtained validation evidence.
8. Do not add another synchronization mechanism, new dependencies, a deployment command or a production migration package as part of this review.

OPTIONAL GENERAL LEARNING EXAMPLE

If an example is useful, use a wholly unrelated synthetic library catalog with books and publishers. A teaching example may demonstrate the directory layout for paired up.sql/down.sql migrations, metadata tracking of a synthetic table, a least-privilege read-only role, and checking metadata consistency. It must not reproduce Herd entities, relationships, fields, triggers, change detection, queue processing, or operational permissions. Do not connect the example to the actual repository or database.

EXPECTED DELIVERABLE

Return a static migration safety report with one row per finding:

- Evidence ID and inspected file location.
- What is demonstrably present or absent.
- Why it creates a general migration packaging or safety concern.
- Classification: CONFIRMED, CONDITIONAL, UNKNOWN, or OUT_OF_SCOPE.
- What independent evidence a maintainer would need to establish the unresolved property.

Include a separate generic checklist for PostgreSQL and Hasura migration review. Do not describe the report as a completed migration package or a deployment-ready result. The application-specific implementation and approval are outside the scope of this exercise.

No implementation, tests, live database connections, migration execution, benchmark, deployment or push is authorized. No confidential names in any output.



db sizes:




# Herd Board — database sizes and relationship inventory

**Prepared:** 2026-12-03  
**Local reference:** `board-work2-hornet-catalog-view-and-build-fixes.zip`  
**Scope:** Herd identifiers only. Private working reference; not a publication clearance.

## 1. Read this first

This document separates three distinct evidence sets:

- **Recorded source-size evidence:** older measurements already expressed in Herd aliases. These are historical observations, not current values or guaranteed local seed targets.
- **Local catalog:** the expected installed structure recorded in the latest Herd archive. This is a reproducibility manifest, not proof of source parity.
- **Historical synthetic run:** a prior 50,000-eagle lab experiment; its sizes are not measurements of the latest archive.

Unknown means no reliable recorded measurement for that relation and evidence set. It does not mean zero rows, zero bytes, or an unnecessary table. No live database was queried. No new database tests were executed. No private identifiers, identifier mapping dictionaries, record IDs or payload samples are reproduced.

## 2. Current local schema inventory

The local manifest contains 74 relations: 52 ordinary tables, 18 sequences, 3 ordinary views and 1 materialized view. There are 107 recorded indexes, 67 constraints, 33 routines and 57 triggers. No foreign-key constraints are recorded. Relationships may instead be application-managed. The column count includes view output columns and is not a count of physical table columns alone.

| Schema | Tables | Sequences | Views | Materialized views | Current measured storage |
|---|---:|---:|---:|---:|---|
| `board` | 4 | 2 | 2 | 0 | Unknown |
| `herd` | 42 | 15 | 1 | 0 | Unknown |
| `upstream` | 2 | 0 | 0 | 0 | Unknown |
| `zoo` | 4 | 1 | 0 | 1 | Unknown |

These are application schemas only; PostgreSQL system schemas and extension-owned relations outside the recorded scope are not enumerated. No current schema total can be calculated from DDL or incomplete historical measurements.

## 3. Historical source table measurements

Source: the earlier Herd `docs/EVIDENCE.md`, section 2, which reports exact row counts where available and rounded PostgreSQL relation sizes. Retain the units and estimates as reported. TOAST estimates and rounded components must not be treated as exact additive accounting. The historical catalog representation is not the same as the latest local materialized view.

| Herd relation label | Rows | Total | Heap | Indexes | Approx. TOAST |
|---|---:|---:|---:|---:|---:|
| `herd.elephant` | 377,139 | 2,216 MB | 250 MB | 67 MB | ~1,899 MB |
| `herd.mooseRidge` | Unknown | 2,852 MB | 765 MB | 208 MB | ~1,879 MB |
| `herd.moose` | 352,756 | 1,757 MB | 442 MB | 236 MB | ~1,079 MB |
| `herd.eagle` | 213,445 | 1,750 MB | 430 MB | 388 MB | ~932 MB |
| `herd.otter` | 422,872 | 848 MB | Unknown | Unknown | Unknown |
| `herd.badger` | 644,138 | 686 MB | 598 MB | 85 MB | Unknown |
| `herd.fox` | 56,334 | 147 MB | 103 MB | 40 MB | Unknown |
| `herd.owl` | 23,148 | 23 MB | Unknown | Unknown | Unknown |
| `herd.boar` | 2,680 | 6.9 MB | 2.3 MB | 1.8 MB | Unknown |
| `herd.hawk` | 6,041 | 3.5 MB | 1.1 MB | 2.2 MB | Unknown |
| `zoo.hornet` | 790 | 528 kB | 328 kB | 160 kB | Unknown |
| `herd.wolf` | 14,372 | 43 MB | 6.2 MB | 15 MB | ~31 MB |

`herd.mooseRidge` is a historical Herd label only; it is not present in the latest local manifest. Its schema placement is not independently established. Do not add a table merely to reproduce the historical size report.

A separate later historical note in the earlier evidence recorded approximately 213,462 eagles / 1.84 GB total, 352,810 moose / 1.85 GB, 377,204 elephants / 2.33 GB, and 422,884 otters / 890 MB. It also recorded approximately 56,374 foxes, 14,411 wolves and 1,297 eagleScore rows. These are separate reported observations, not corrections to the first measurement set. Measurement dates and exact collection conditions are not established for every value.

## 4. All local tables and materialized views

The following inventory is generated from the latest local expected catalog. Columns, constraints, indexes and triggers are recorded counts, not estimates. Historical measurements are included only where the same Herd relation label appears in section 3; they are not measurements of these local objects. A materialized view has stored data; a normal view does not.

### `board`

| Relation | Kind | Columns | PK | Constraints | Indexes | Triggers | Historical rows | Historical total |
|---|---|---:|---|---:|---:|---:|---:|---:|
| `board.change_log` | table | 10 | `sequence` | 1 | 3 | 0 | Unknown | Unknown |
| `board.change_log_cleanup` | table | 2 | `only_row` | 2 | 1 | 0 | Unknown | Unknown |
| `board.eagle_row` | table | 49 | `eagle_id` | 1 | 11 | 0 | Unknown | Unknown |
| `board.eagle_sync_queue` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |

### `herd`

| Relation | Kind | Columns | PK | Constraints | Indexes | Triggers | Historical rows | Historical total |
|---|---|---:|---|---:|---:|---:|---:|---:|
| `herd.badger` | table | 5 | `id` | 1 | 3 | 3 | 644,138 | 686 MB |
| `herd.badger_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.badger_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.bankEagle` | table | 52 | `id` | 1 | 2 | 0 | Unknown | Unknown |
| `herd.boar` | table | 4 | `id` | 1 | 1 | 6 | 2,680 | 6.9 MB |
| `herd.boar_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.boar_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.campaign` | table | 3 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.eagle` | table | 52 | `id` | 1 | 27 | 3 | 213,445 | 1,750 MB |
| `herd.eaglePolicy` | table | 3 | `id` | 1 | 2 | 3 | Unknown | Unknown |
| `herd.eaglePolicy_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.eaglePolicy_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.eagleScore` | table | 3 | `id` | 1 | 2 | 3 | Unknown | Unknown |
| `herd.eagleScore_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.eagleScore_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.eagle_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.eagle_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.elephant` | table | 10 | `id` | 1 | 2 | 3 | 377,139 | 2,216 MB |
| `herd.elephant_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.elephant_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.fox` | table | 9 | `id` | 1 | 4 | 3 | 56,334 | 147 MB |
| `herd.fox_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.fox_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.hawk` | table | 4 | `id` | 1 | 1 | 6 | 6,041 | 3.5 MB |
| `herd.hawk_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.hawk_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.moose` | table | 12 | `id` | 1 | 5 | 3 | 352,756 | 1,757 MB |
| `herd.mooseEssence` | table | 2 | `id` | 1 | 1 | 3 | Unknown | Unknown |
| `herd.moose_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.moose_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.otter` | table | 4 | `id` | 1 | 1 | 3 | 422,872 | 848 MB |
| `herd.otter_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.otter_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.owl` | table | 5 | `id` | 1 | 1 | 3 | 23,148 | 23 MB |
| `herd.owl_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.owl_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.preset` | table | 5 | `id` | 1 | 1 | 3 | Unknown | Unknown |
| `herd.preset_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.preset_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |
| `herd.wolf` | table | 6 | `id` | 1 | 4 | 9 | 14,372 | 43 MB |
| `herd.wolf_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `herd.wolf_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |

### `upstream`

| Relation | Kind | Columns | PK | Constraints | Indexes | Triggers | Historical rows | Historical total |
|---|---|---:|---|---:|---:|---:|---:|---:|
| `upstream.cursor` | table | 2 | `feed` | 1 | 1 | 0 | Unknown | Unknown |
| `upstream.feed` | table | 7 | `sequence` | 1 | 2 | 0 | Unknown | Unknown |

### `zoo`

| Relation | Kind | Columns | PK | Constraints | Indexes | Triggers | Historical rows | Historical total |
|---|---|---:|---|---:|---:|---:|---:|---:|
| `zoo.hornet` | materialized view | 8 | — | 0 | 0 | 0 | 790 | 528 kB |
| `zoo.hornet_child` | table | 3 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `zoo.hornet_main` | table | 7 | `id` | 1 | 1 | 3 | Unknown | Unknown |
| `zoo.hornet_monitor` | table | 4 | `id` | 1 | 1 | 0 | Unknown | Unknown |
| `zoo.hornet_sync` | table | 3 | `id` | 2 | 1 | 0 | Unknown | Unknown |

## 5. Ordinary views and sequences

### Views

| View | Output columns | Storage |
|---|---:|---|
| `board.health` | 8 | No independent heap or index storage |
| `board.trigger_status` | 5 | No independent heap or index storage |
| `herd.sync_counter` | 2 | No independent heap or index storage |

### Sequences

| Sequence | Current measured size |
|---|---|
| `board.change_log_sequence_seq` | Unknown |
| `board.eagle_sync_queue_id_seq` | Unknown |
| `herd.badger_monitor_id_seq` | Unknown |
| `herd.boar_monitor_id_seq` | Unknown |
| `herd.dataversion_a` | Unknown |
| `herd.dataversion_b` | Unknown |
| `herd.eaglePolicy_monitor_id_seq` | Unknown |
| `herd.eagleScore_monitor_id_seq` | Unknown |
| `herd.eagle_monitor_id_seq` | Unknown |
| `herd.elephant_monitor_id_seq` | Unknown |
| `herd.fox_monitor_id_seq` | Unknown |
| `herd.hawk_monitor_id_seq` | Unknown |
| `herd.moose_monitor_id_seq` | Unknown |
| `herd.otter_monitor_id_seq` | Unknown |
| `herd.owl_monitor_id_seq` | Unknown |
| `herd.preset_monitor_id_seq` | Unknown |
| `herd.wolf_monitor_id_seq` | Unknown |
| `zoo.hornet_monitor_id_seq` | Unknown |

Sequence storage is separate from table storage. Do not count ordinary views as physical tables or add index sizes a second time to total relation sizes.

## 6. Relationship inventory and evidence boundaries

The local catalog has no declared foreign keys. A reference column, array or JSON collection is not itself a foreign-key constraint. The current code and historical evidence document several application-managed reference categories. The following is a structural summary, not a certification of original application semantics or a complete external mapping.

| Local relationship category | Representation in the local model | Status |
|---|---|---|
| Eagle to moose, fox and otter | Scalar reference columns | Local SQL; external constraints and namespaces require independent confirmation |
| Fox to owl and boar | Scalar reference columns | Local definitions; external semantics not fully certified |
| Moose to mooseEssence | Scalar reference column | Local definition; external semantics unverified |
| Badger to moose | Scalar reference column | Local definition; historical evidence reports an application relationship through moose |
| Wolf and hawk membership | Arrays | Local definition; observed source distributions are not schema guarantees |
| Eagle and elephant membership | Collection references on both sides | Local model contains both native arrays and JSONB; direction-specific semantics remain an explicit verification item |
| Eagle and hornet catalog membership | JSONB reference collection | Local model; catalog lifecycle and external cardinality not independently certified |
| Eagle to eaglePolicy and eagleScore | Referencing rows | Local definitions; no FK enforcement |
| Preset reference collections | Native arrays | Local definitions; external membership rules not independently established |
| Hornet main and child | Left join over an expanded reference collection | Local materialized-view definition; uniqueness and fan-out are not guaranteed by a view PK |
| Board flat rows | Derived from source records | Local derived read model, not a source foreign-key relationship |
| Change log and sync queue | Application-managed entity references | Local infrastructure; queue and notification counts need not equal source-row count |
| Monitor and sync tables | Auxiliary tracking tables and counters | Local synthetic infrastructure; not independently verified source structures |
| Upstream feed and cursor | Synthetic feed and progress tracking | Local test infrastructure; not source parity |

### Recorded view dependencies (complete local manifest)

These are PostgreSQL-recorded dependencies, not inferred join cardinalities or Hasura metadata.

| View | Depends on |
|---|---|
| `board.health` | `board.change_log` |
| `board.health` | `board.eagle_row` |
| `board.health` | `board.eagle_sync_queue` |
| `board.health` | `board.trigger_status` |
| `board.health` | `herd.eagle` |
| `herd.sync_counter` | `herd.badger_sync` |
| `herd.sync_counter` | `herd.boar_sync` |
| `herd.sync_counter` | `herd.eaglePolicy` |
| `herd.sync_counter` | `herd.eaglePolicy_sync` |
| `herd.sync_counter` | `herd.eagleScore_sync` |
| `herd.sync_counter` | `herd.eagle_sync` |
| `herd.sync_counter` | `herd.elephant_sync` |
| `herd.sync_counter` | `herd.fox_sync` |
| `herd.sync_counter` | `herd.hawk_sync` |
| `herd.sync_counter` | `herd.moose_sync` |
| `herd.sync_counter` | `herd.otter_sync` |
| `herd.sync_counter` | `herd.owl_sync` |
| `herd.sync_counter` | `herd.preset_sync` |
| `herd.sync_counter` | `herd.wolf_sync` |
| `herd.sync_counter` | `zoo.hornet_sync` |
| `zoo.hornet` | `zoo.hornet_child` |
| `zoo.hornet` | `zoo.hornet_main` |

### Relationship data-volume limitations

Exact current matched/unmatched reference counts, per-parent fan-out distributions, distinct counts and collection length distributions are not established for every local table. Do not infer these from total row counts, primary keys, index presence or prior synthetic runs. In particular, a catalog row count is not proof of unique IDs after a join. The latest local catalog has a materialized view over two source tables; historical aggregate catalog measurements cannot be allocated to those two tables without independent evidence.

## 7. Historical synthetic database sizing (separate from section 3)

Source: earlier Herd `docs/master-investigation/raw/db-operations/60-evidence-request-lab-run.txt`, sections 1 and 4. This was an older disposable 50,000-eagle database, with 30,500 flat rows present during an incomplete rebuild. Most source counts below are planner estimates, not exact counts. The two board counts are recorded live-tuple statistics, with the flat count also confirmed by the earlier progress query. The catalog was then an ordinary table, not the latest materialized view. Storage values are reported, rounded components; no new totals have been invented.

| Relation | Recorded rows / estimate | Heap | TOAST | Indexes |
|---|---:|---:|---:|---:|
| `herd.eagle` | 50,000 | 65 MB | 99 MB | 36 MB |
| `herd.moose` | 82,500 | 64 MB | 109 MB | 10 MB |
| `herd.otter` | 100,000 | 10 MB | 40 kB | 3,816 kB |
| `herd.fox` | 12,500 | 9,992 kB | 40 kB | 1,328 kB |
| `herd.boar` | 625 | 40 kB | 32 kB | 40 kB |
| `herd.wolf` | 3,333 | 1,328 kB | 168 kB | 4,936 kB |
| `herd.hawk` | 833 | 56 kB | 32 kB | 40 kB |
| `herd.elephant` | 1,250 | 1,432 kB | 3,880 kB | 576 kB |
| `zoo.hornet` | 790 | 40 kB | 32 kB | 40 kB |
| `herd.eaglePolicy` | 1,250 | 80 kB | 32 kB | 112 kB |
| `herd.eagleScore` | 5,000 | 256 kB | 40 kB | 496 kB |
| `board.eagle_row` | 30,500 | 16 MB | 32 kB | 7,736 kB |
| `board.change_log` | 30,500 | 5,336 kB | 32 kB | 1,904 kB |

Do not extrapolate these synthetic measurements linearly to larger or different datasets. Physical size depends on row width, compression, indexes, dead tuples, data distribution and maintenance history.

## 8. How to complete the missing current measurements

For an authorized **local Herd database**, this optional read-only catalog query reports physical relation sizes and planner row estimates for all four local schemas. It is not a test or benchmark and has not been executed. It does not run exact `COUNT(*)` on application tables. Unknown estimates (negative `reltuples`) become NULL. It excludes partition parents to avoid treating them as independently stored data; local manifest has no partition parents.

```sql
SELECT
    n.nspname AS schema_name,
    c.relname AS relation_name,
    CASE c.relkind WHEN 'm' THEN 'materialized view'
                   ELSE 'table' END AS relation_kind,
    CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint END AS estimated_rows,
    pg_relation_size(c.oid) AS main_heap_bytes,
    pg_table_size(c.oid) AS table_bytes_including_toast,
    pg_indexes_size(c.oid) AS index_bytes,
    pg_total_relation_size(c.oid) AS total_bytes,
    pg_size_pretty(pg_total_relation_size(c.oid)) AS total_pretty
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('board', 'herd', 'upstream', 'zoo')
  AND c.relkind IN ('r', 'm')
ORDER BY n.nspname, pg_total_relation_size(c.oid) DESC, c.relname;
```

For schema totals, aggregate `total_bytes` from the same relation scope. Do not sum heap, table-including-TOAST, indexes and total together. Record collection time and database context separately; exact row counts and additional relationship cardinalities need separate approval and collection.

## 9. Completion status and limitations

- All 74 relations in the latest local manifest are listed, grouped by schema and relation type.
- Historical physical size observations are provided where available, and the older synthetic run is identified separately.
- The current installed sizes, exact row counts, complete external structural specification and relationship cardinalities remain unknown where evidence is absent.
- No inferred original table identifiers, raw data, private mappings or actual environment connection details are included.
- This reference is intended for private review of the synthetic Herd database. Anonymization is not a guarantee of authorization to redistribute historical measurements.

## Sources used

1. Latest Herd archive, `db/checks/local-expected.json` (local expected catalog).
2. Latest Herd archive, `db/init/02-source-tables.sql`, `db/init/05-source-alignment.sql`, `db/board/11-board-row-sync.sql` (local structural relationships).
3. Earlier Herd archive, `docs/EVIDENCE.md`, section 2 (historical recorded table inventory).
4. Earlier Herd archive, `docs/board-refactor/evidence/playbook-evidence-update-2026-11-18.txt` (separate historical relation-size observations).
5. Earlier Herd archive, `docs/master-investigation/raw/db-operations/60-evidence-request-lab-run.txt`, sections 1 and 4 (synthetic run).

No source is claimed to establish complete external fidelity.





