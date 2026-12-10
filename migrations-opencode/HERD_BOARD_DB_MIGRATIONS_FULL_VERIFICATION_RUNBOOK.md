# Herd Board — Complete database verification, correction and production readiness runbook

**Scope:** actual Herd repository, PostgreSQL, existing Hasura migrations/metadata, source schema and relationships, initialization, triggers, synchronization, change log, read consistency, query parity and production capacity.

**Purpose:** find incorrect mappings, incorrect joins/types/relationships, missing events, data loss, slow operations and operational failures, then correct them. A migration applying successfully is not proof that the Board is correct.

**Baseline:** the `board-work2-migration-review-updates` branch and reviewable migration reference. The actual repository, source DDL, source replication behavior and actual business requirements are authoritative. Do not treat synthetic field names or types as production facts. The alternate coalescing branch is not the baseline.

**Execution status:** this runbook is a verification and implementation assignment; no PostgreSQL/Hasura execution or performance results are claimed here. SQL examples use the reference schema unless specified. Adapt names, IDs, types, constraints, roles and versions before executing. Record the exact command and outcome. Do not create a massive new test framework merely to perform this review; use existing tests, SQL, controlled fixtures, k6, logs and metrics.

## Contents

0. Instructions, safety, evidence register
1. Actual source schema, relationships, joins, types and indexes
2. Migration installation, initial build and rollback
3. Trigger installation, behavior and dependency matrix
4. Concurrency, queue durability, batching and failure
5. Source table replacement and replication
6. Change log, read consistency and missed updates
7. Independent Board correctness and deployment gates
8. Measurements, workload matrix and bottleneck investigation
9. Production readiness and required correction deliverables
Appendices A–B. Full reference column mappings, Board tables and Hasura metadata

---

## Before anything else: decisions already taken and facts already established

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

## 0. Instructions for Claude / implementation team

1. Inspect actual code, migration history, deployment and source definitions before running checks.
2. Build the inventory and mapping matrices below. Verify every Board column, dependency and every named source table against the actual repository; do not sample away fields.
3. Execute the safe catalog checks and inspect existing tests. Run mutating scenarios only against an explicitly authorized disposable or integration database. Never write test records into production, reset the database, disable real triggers or truncate live queues/logs.
4. Correct all confirmed mappings, SQL joins, types, trigger coverage, migration/rollback, index or notification defects. Make the smallest correct changes. For an already applied migration add a forward migration, never rewrite history.
5. Re-run affected checks after each correction. Record before/after results and correctness/performance implications. Do not assert a mapping is verified merely because SQL compiles or both implementation and validation use the same formula.
6. If information is unavailable, mark **UNRESOLVED** and identify exact file, field, source evidence, impact, alternatives and required manual decision. Preserve unrelated behavior; do not guess missing mappings or silently drop functionality.
7. Separate confirmed defects from plausible risks and optimization hypotheses. Prioritize correctness and freshness; introduce complexity only if justified.
8. Return complete corrected migration/metadata files, relevant runtime corrections, the filled matrices, evidence, measured timings and a go/no-go verdict. No shared/prod migration execution without authorization.

### Safety / environment codes

| Code | Meaning |
|---|---|
| S | Static inspection; no database needed |
| R | Read-only catalog or bounded diagnostic query; can be considered for production by DBA |
| H | Heavy read-only query; integration first, production only with DBA approval/time and load limits |
| I | Mutating, committed, fault-injection or load scenario; disposable/authorized integration ONLY |
| D | Deployment exercise; isolated Hasura project/database unless explicitly approved release |
| M | Measurement with existing instrumentation; select appropriate environment |

Read-only queries can still be costly or take locks. Use approved roles, bounded timeouts and a small sample first. EXPLAIN ANALYZE executes its SQL. A SELECT calling a write function is NOT read-only. Rollback does not undo all side effects (e.g., sequence advancement, external trigger integrations), so rollback-based fixtures are still integration-only. Never log secrets, connection URLs, sensitive source payloads or production raw IDs into shared reports.

### Evidence register — fill for every check

| Test ID | Env/build/commit | Setup & exact command | Expected | Observed (redacted) | Duration | Pass/Fail/Blocked | Cause/fix/owner | Retest |
|---|---|---|---|---|---|---|---|---|

Save sanitized artifacts in a dated run directory. Record PostgreSQL/Hasura versions, topology, row counts, active indexes, source change rates, service settings, fixture seed, workload/CPU/RAM limits, baseline load and clock synchronization. Never compare two runs with substantially different datasets or workloads without noting it.

---

# 1. Actual source schema and mapping audit (mandatory before deployment)

## 1.1 Catalog and version checks

**MAP-01 (R):** verify primary/replica identity, extensions, schema, table types, ownership, privileges, source columns, defaults, constraints, views, indexes and trigger definitions. Run with the actual migration role and service read/write/monitor roles independently.

Reference commands (use approved DB connection, never echo secret):

```bash
hasura version
hasura migrate status --database-name default
# From reference repo, catalog-manifest output is read-only:
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v schemas=herd,zoo,board -f db/checks/catalog-manifest.sql > schema-manifest.txt
```

```sql
SELECT current_database(), current_user, current_setting('server_version'),
       pg_is_in_recovery();
SELECT extname, extversion FROM pg_extension ORDER BY extname;
SELECT name, setting, unit FROM pg_settings WHERE name IN
 ('max_connections','max_locks_per_transaction','statement_timeout','lock_timeout',
  'idle_in_transaction_session_timeout','work_mem','maintenance_work_mem','jit',
  'synchronous_commit','max_wal_size','wal_level','track_io_timing','autovacuum');
SELECT n.nspname, c.relname, c.relkind, c.oid, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('herd','zoo','board') AND c.relkind IN ('r','p','v','m')
ORDER BY 1,2;
SELECT table_schema, table_name, ordinal_position, column_name, data_type,
       udt_schema, udt_name, is_nullable, column_default, character_maximum_length
FROM information_schema.columns
WHERE table_schema IN ('herd','zoo','board')
ORDER BY 1,2,3;
SELECT n.nspname,c.relname,con.conname,pg_get_constraintdef(con.oid)
FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('herd','zoo','board') ORDER BY 1,2,3;
```

Pass: actual objects and contracts match the implementation, supported DB version/extension/roles established, no assumed source object or type remains. Inspect actual Hasura source name, migrations paths, metadata format, DDL transaction behavior and proxy timeouts, not merely config from the reference branch.

## 1.2 Complete mapping matrix — fill one row per field/expression

| Reference schema.table.field/expression | Actual schema.table.field/expression | Actual SQL type, nullability, default | Identifier namespace / units / value semantics | Source evidence (DDL + actual caller) | Consumers and trigger dependency | Status | Correction & verification |
|---|---|---|---|---|---|---|---|

Status: EXACT / ADAPTED / DERIVED / NOT APPLICABLE (prove) / UNRESOLVED.

For each source and Board table review primary keys, foreign keys or implicit relations, case-sensitive identifiers, types (varchar/text/uuid/int/bigint/boolean/enum/jsonb/array/geometry), array element types, nullable/missing/empty values, defaults, length, collation, time zone, status and comparison behavior. Verify casts never collapse leading zeros, overflow, compare numeric identifiers as strings incorrectly or defeat indexes. Confirm actual source and schema names; no synthetic columns or tables in real migration. Check column-level permissions and service SQL contract.

**MAP-02 (S/R):** every Board table and column must be covered; extract actual inventory then reconcile with all service SQL, trigger functions, shared contract types, filter, grouping and sorting mappings. Verify every field in `board.changed_fields` and every `FLAT_FIELD` dependency against installed flat columns; compare trigger conditions and all direct-source query dependencies. No extra or missing meaningful columns.

### Reference relationship inventory — investigate all, not just examples

| Relationship / calculation | Reference expectation | What must be proven from actual source |
|---|---|---|
| Eagle primary ID | herd.eagle.id | Selection/entity identifier is correct, unique and stable |
| Eagle feather code | eagle.featherCode | Actual legacy/business-code namespace, duplicate/null/leading zero behavior |
| Eagle to moose | eagle.mooseId -> moose.id | Missing vs null site, location, labels, blocked state, partner |
| Eagle to fox | eagle.foxId -> fox.denId | Distinct from fox primary ID; cardinality and unique denId |
| Fox to owl / boar | fox.owlId / fox.boarId -> parent.id | Parent selection ID vs label/number; disappearing parent |
| Eagle to otter | eagle.otterId -> otter.id | Existence, name, entity fields and filter options |
| Eagle to wolf | wolf.preyIds contains eagle.featherCode | Correct array type, identifier namespace and many-to-many cardinality |
| Wolf to hawk | wolf.hawkIds -> hawk.id | Multi-step relationship, duplicates, missing catalog rows |
| Eagle to elephant selection | elephant.eagleIds contains eagle.id | Actual selection membership direction and ID namespace |
| Eagle to elephant labels | eagle.elephantIds JSON array -> elephant.id | Independent label direction; prove why they differ if they do |
| Eagle to hornet | eagle.hornetIds -> zoo.hornet_main.id | Actual source table vs view/MV, duplicate/missing label behavior |
| Policy | eaglePolicy.eagleId -> eagle.id | Existence vs specific status, duplicates and deletions |
| Score / campaign | eagleScore.eagleId -> eagle.id; campaignId | Exact ID namespace/type, eligibility and multiple campaigns |
| Moose essence | moose.essenceId -> mooseEssence.id | Entity document value and notification coverage |
| Badger membership | eagle.attackableIds -> badger.ref | Not badger.id; ordering, duplicate references and document/version |
| Preset selection | preset.foxIds/owlIds/boarIds | Actual selection namespace, expansion, direct filter labels |
| Entity document | eagle.pelt/reducedEntity/connectedPlans plus source joins | Exact original behavior, priority fields, version/hash coverage |
| Filter options | flat selection + source otter/wolf/hawk/boar | Actual existence predicates, label sources/conditions/cap |
| Geography | moose.location -> geometry(Point,4326) | SRID, axis order, missing/malformed values, polygon boundary semantics |
| Bank/other source | Separate contract if relevant | Do not invent mapping; exclude only with evidence |

## 1.3 Relationship cardinality and join correction

**MAP-03 (H):** confirm key uniqueness; missing/duplicate join targets; actual cardinality; intended inner vs left join; one row per eagle; distinguish valid missing relationships from corrupt data. These queries are reference examples; adapt and use bounded samples first:

```sql
-- Fox join is denId, not fox.id (verify real mapping).
SELECT "denId", count(*) FROM herd.fox GROUP BY "denId"
HAVING count(*) > 1 LIMIT 50;
SELECT ref,count(*) FROM herd.badger GROUP BY ref HAVING count(*)>1 LIMIT 50;
SELECT "featherCode",count(*) FROM herd.eagle GROUP BY "featherCode"
HAVING count(*)>1 LIMIT 50; -- duplicates may be valid: establish intended semantics
SELECT count(*) AS dangling_moose_references
FROM herd.eagle e LEFT JOIN herd.moose m ON m.id=e."mooseId"
WHERE e."mooseId" IS NOT NULL AND m.id IS NULL;
SELECT count(*) AS dangling_fox_references
FROM herd.eagle e LEFT JOIN herd.fox f ON f."denId"=e."foxId"
WHERE e."foxId" IS NOT NULL AND f.id IS NULL;
SELECT jsonb_typeof("elephantIds"),count(*) FROM herd.eagle GROUP BY 1;
SELECT jsonb_typeof("hornetIds"),count(*) FROM herd.eagle GROUP BY 1;
SELECT ST_SRID(location),GeometryType(location),count(*)
FROM herd.moose WHERE location IS NOT NULL GROUP BY 1,2;
```

For every relationship, test a known correct match, no match, null, duplicate, missing parent, moved relationship, one-to-many and many-to-many, old/new key changes. Verify actual row count before/after joins; a flat query producing more than one row for the same eagle is a correctness defect. Do not fix fan-out by arbitrary DISTINCT/LIMIT 1 if that drops legitimate data. Correct the key or aggregation; document business rule.

**MAP-04 (I/H):** construct an independent oracle from actual source SQL/business requirements. Compare every Board flat field with oracle output by ID, not just overall counts or a second invocation of the same sync function. For arrays, compare expected set or order depending on actual semantics; for timestamps use correct units/zone; for geo verify coordinates and SRID. Independently compare board selections, grouped results, counts, filter options and entity documents with actual original queries. Verify selected label names, empty/null labels, group counts before 10,000 cap, deterministic sorting and correct identifier namespace.

Example independent reference membership queries:

```sql
WITH sampled AS (
  SELECT id,"featherCode" FROM herd.eagle ORDER BY id LIMIT 100
), expected AS (
  SELECT e.id, ARRAY(SELECT DISTINCT w.id::text FROM herd.wolf w
    WHERE w."preyIds" @> ARRAY[e."featherCode"]::varchar[] ORDER BY w.id::text) AS wolf_ids,
    ARRAY(SELECT DISTINCT p.id::text FROM herd.elephant p
    WHERE p."eagleIds" @> ARRAY[e.id]::varchar[] ORDER BY p.id::text) AS elephant_ids
  FROM sampled e
)
SELECT x.id,x.wolf_ids,b.wolf_ids,x.elephant_ids,b.elephant_ids
FROM expected x LEFT JOIN board.eagle_row b ON b.eagle_id=x.id
WHERE b.eagle_id IS NULL OR x.wolf_ids IS DISTINCT FROM b.wolf_ids
OR x.elephant_ids IS DISTINCT FROM b.elephant_ids;
```

Expected: zero mismatches **after synchronization catches up**, with the actual oracle verified independently. Expand across the complete dataset where authorized, especially rare/high-fanout cases. Explicitly compare fox/den, policy/campaign, elephant dual direction, hornet catalog/MV and all null/status semantics. A shared wrong assumption can make both an implementation and its internally derived check pass; use original queries/requirements as evidence.

## 1.4 Index inventory and correction

**IDX-01 (R):** inventory index definitions, ownership and validity; compare to actual query operators and required keys rather than relying on a particular index name.

```sql
SELECT tn.nspname AS schema_name,t.relname AS table_name,i.relname AS index_name,
       am.amname,ix.indisvalid,ix.indisready,ix.indisunique,
       pg_get_indexdef(i.oid) AS definition,
       pg_get_expr(ix.indpred,ix.indrelid) AS predicate,
       obj_description(i.oid,'pg_class') AS ownership_comment
FROM pg_index ix JOIN pg_class t ON t.oid=ix.indrelid
JOIN pg_class i ON i.oid=ix.indexrelid
JOIN pg_namespace tn ON tn.oid=t.relnamespace JOIN pg_am am ON am.oid=i.relam
WHERE tn.nspname IN ('herd','zoo','board')
ORDER BY 1,2,3;
```

Fill per-index table: source/Board ownership, required operation, actual column/expression, operator class/type, predicate, equivalent index, EXPLAIN plan, write/storage cost, keep/add/change/remove decision. Confirm source GIN membership operators for wolf.preyIds/wolf.hawkIds, elephant.eagleIds and eagle JSONB memberships; B-tree source keys incl. fox.denId, policy/score eagleId; Board selection/geo/transaction-id/log age indexes; queue claim and retry predicates. Check whether partial indexes actually match query predicates. An index's absence is NOT detected by a check for invalid indexes only. Avoid unnecessary duplicates, never remove existing source-owned indexes without separate approval. Measure actual plans before adding indexes for every filter.

**IDX-02 (H/I):** EXPLAIN representative small/large membership queries, keyset, join and Board queries. Compare real scans, estimated/actual rows, loops, buffers, temp spill, sort, index rechecks and durations; use representative parameter sizes.

```sql
EXPLAIN (COSTS,VERBOSE) SELECT id FROM herd.eagle
WHERE "featherCode" = ANY(ARRAY['REPLACE_WITH_APPROVED_CODE']::varchar[]);
EXPLAIN (COSTS,VERBOSE) SELECT id FROM herd.wolf
WHERE "preyIds" @> ARRAY['REPLACE_WITH_APPROVED_CODE']::varchar[];
EXPLAIN (COSTS,VERBOSE) SELECT id FROM herd.eagle
WHERE "elephantIds" ?| ARRAY['REPLACE_WITH_APPROVED_ID']::text[];
```

On integration run EXPLAIN (ANALYZE, BUFFERS, WAL, SETTINGS), using actual types and version support, with representative bind parameters. For write functions, use isolated fixtures and rollback only; never run production EXPLAIN ANALYZE on a write function. Extract the inner SQL for its plan because timing the wrapper alone does not reveal join bottlenecks. Verify planner statistics, production parameter distributions, source write cost and index size. Index selection need not always be an index scan; judge cost and cardinality.

---

# 2. Migration, initialization and rollback verification

| ID | Env | Exercise | Acceptance |
|---|---|---|---|
| MIG-01 | D | Clean database with actual source schema, no Board, apply exact Hasura versions in dependency order | All up migrations recorded once; expected objects/metadata correct; no manual build script |
| MIG-02 | D | Empty and minimal source datasets | Initial build completes; no false failure for zero rows |
| MIG-03 | D | Data sets of 499, 500, 501, 1,000, 10,000 and representative full source size | No missing/duplicate IDs or skipped tail; actual batch timings |
| MIG-04 | D | Re-run normal Hasura migration apply | No unintended reinstall/rebuild; no duplicate triggers |
| MIG-05 | D | Fail mid-DDL (missing column/table or permission) on a clone | Failed migration rolls back; prior committed migrations explicitly identified; no service startup |
| MIG-06 | D | Fail initial build intentionally after multiple batches in clone | Final transactional migration rolls back; no partial published rows; clean supported retry |
| MIG-07 | D | Cancel Hasura request/lose connection during migration | Verify actual DB and migration history before retry; no ambiguous false success |
| MIG-08 | D | Roll back applied Board versions in reverse order | Board-owned objects removed; original source counts/definitions/metadata preserved; source-owned indexes reused and preserved |
| MIG-09 | D | Apply after complete rollback | Deterministic clean reinstall; no residue |
| MIG-10 | D | Existing equivalent valid source index; wrong-name/invalid index cases | Reuse correct index; reject or safely address wrong/invalid definition; never drop unrelated index |
| MIG-11 | D | Existing schema or conflicting trigger names | Clearly fail or follow explicit forward migration; no overwrite of unrelated objects |
| MIG-12 | D | Metadata merge and rollback | Existing Hasura sources, tracked tables, permissions and relations preserved |
| MIG-13 | D | Start service before final migration (controlled test) | Deployment gate refuses normal availability; no empty/incomplete result served as ready |
| MIG-14 | D | Source writer not paused / lock conflict | Clearly fail or follow proven online protocol; no silent truncation of events |
| MIG-15 | D | Actual service-role privileges, primary/replica and replication roles | All supported paths operate correctly without excessive privileges |

Use actual source and versions, never blindly `--all-databases` or `--down all` on shared history. Record migration status before/after, catalog before/after, source data invariants and error logs. Existing local scripts `npm run db:install`, `board:build`, `board:check`, `db:reset` are for disposable reference environments, not production.

## 2.1 Initialization measurements

Record separate wall timings for every migration and phase. Use Hasura logs and timestamps; server timing and DDL request wall time are different. Existing reference phases: index creation, trigger attachment, source lock acquisition, keyset batches, flat write, CLUSTER, ANALYZE, trigger and row validation, initial log handling, commit. Capture first batch, p50/p95/p99/max or histogram per batch and slowest IDs only in private secure evidence. Batch counts are requested IDs, not necessarily distinct source events. For transactional initial builds, 500-id chunks do not commit independently. Compare cold and warm runs separately, repeat matched scenarios; use realistic data scale and distributions.

| Phase | Rows / batches | Wall sec | DB CPU/IO | WAL bytes | Temp bytes | Lock wait | Notes / bottleneck |
|---|---:|---:|---|---:|---:|---:|---|

**INIT-01 (D/M):** compare index-before vs index-after population (clone only), with equivalent final valid indexes and correct trigger/reader ordering. Measure no-op guard, initial log volume, secondary index cost, optional CLUSTER and full recomputation; do not remove correctness checks arbitrarily. Test keyset ID boundary/collation and real type. Measure advisory lock accumulation and explicit source locks; prove any lockless internal write path cannot be used concurrently or accidentally bypass runtime serialization. Log initial duplicate/missing data. Validate initial notifications are cleared only with stopped consumers and proven no prior live events.

Useful read-only monitoring from a second session while authorized install runs:

```sql
SELECT pid,application_name,state,wait_event_type,wait_event,
       clock_timestamp()-xact_start AS xact_age,
       clock_timestamp()-query_start AS query_age,pg_blocking_pids(pid) AS blockers
FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
ORDER BY xact_start NULLS LAST;
SELECT pid,locktype,mode,granted,count(*) FROM pg_locks
GROUP BY pid,locktype,mode,granted ORDER BY count(*) DESC;
SELECT pid,relid::regclass,phase,blocks_total,blocks_done,tuples_total,tuples_done
FROM pg_stat_progress_create_index WHERE datname=current_database();
SELECT pid,relid::regclass,phase,heap_tuples_scanned,heap_tuples_written
FROM pg_stat_progress_cluster WHERE datname=current_database();
SELECT wal_records,wal_fpi,wal_bytes,stats_reset FROM pg_stat_wal;
SELECT pg_current_wal_insert_lsn(); -- primary only
```

Take start/end counter snapshots; calculate deltas, not global reset. WAL counter is cluster-wide and includes other workloads; attribute only when isolated or clearly label combined. Inspect `pg_stat_statements` if already installed and authorized; no extension/parameter changes just to collect metrics without approval. Use actual versions/permissions. `RAISE NOTICE` may not surface in Hasura; verify logs and existing metrics rather than assuming progress notices are visible.

---

# 3. Trigger installation verification — safe production catalog checks

**TRG-01 (R):** expected inventory against actual table OID, definition, trigger args, function schema, operation, transition tables and enabled state. Original reference expects 19 trigger function/table-prefix combinations × 3 events = 57 triggers across 15 source tables. Adapt expected inventory to actual source mechanism. A count alone does not prove correct placement or function. A missing trigger cannot be detected merely by counting incorrectly enabled triggers.

```bash
# Reference script; adapt expected source inventory first
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/checks/board-expected-triggers.sql
```

Expected zero discrepancy rows. Script output is not automatically a failing exit code; deployment gate must explicitly fail on discrepancies.

```sql
SELECT n.nspname,t.relname,t.oid AS source_oid,tr.tgname,tr.tgenabled,
       fn.nspname AS function_schema,p.proname,pg_get_triggerdef(tr.oid)
FROM pg_trigger tr JOIN pg_class t ON tr.tgrelid=t.oid
JOIN pg_namespace n ON n.oid=t.relnamespace
JOIN pg_proc p ON p.oid=tr.tgfoid JOIN pg_namespace fn ON fn.oid=p.pronamespace
WHERE NOT tr.tgisinternal AND (fn.nspname='board' OR tr.tgname LIKE 'board\_%')
ORDER BY 1,2,4;
```

Verify actual replication semantics for ENABLE ALWAYS vs ordinary enabled state. Validate trigger installer cannot silently replace unrelated triggers. Check source role privileges and actual source DML. Never run destructive trigger removal in prod for testing.

**TRG-02 (I):** deliberately omit/disable one trigger on clone; check installation/health validation detects specific table/event. Repeat for wrong function, wrong event/transition table, and stale table OID after source replacement. Test missing index separately. Ensure failures stop deployment/notify; normal service health must not claim database correctness merely because queue is empty.

## 3.1 Functional trigger and notification matrix

Each case: use isolated synthetic fixture, capture previous flat/document/query result, source SQL, commit time, observed log type/keys/impact/changed_fields, queue entries, new flat row, client-visible result, delay, expected independent original-source result. For each source table run INSERT/UPDATE/DELETE and negative/no-op test; vary nullable fields, identifier changes, duplicates, additions/removals/reorder and irrelevant columns. In actual repo expand matrix to every field in every source trigger and every query dependency.

| ID | Source | Change | Must verify |
|---|---|---|---|
| TRG-03 | eagle | insert/update/delete ID, featherCode, site, fox, otter | Flat presence, old/new selection keys, entity versions, board/count |
| TRG-04 | eagle | all filter/group/sort columns, including null transitions | Correct value, changed field, relevant query invalidation |
| TRG-05 | eagle | pelt/reducedEntity/linkStatus/connectedPlans/attackableIds | Document and version change even when flat row unchanged |
| TRG-06 | moose | location, code, blocked state, partner, meadow, cause, existence | Map, filters, group labels, entity and missing site semantics |
| TRG-07 | moose | pelt, isRestricted, essenceId, updatedAt | Entity-only notification without flat-row change |
| TRG-08 | fox | denId, primary id, name, number, owl/boar links | Correct namespace and old/new join, labels/version |
| TRG-09 | owl/boar | name, number, insert/delete/move | Entity document, applicable flat label and filter options |
| TRG-10 | otter | name, insert/delete, updatedAt | Entity, flat label, direct source options and option existence |
| TRG-11 | wolf | prey membership add/remove, rename, hawk membership | Old/new selection, flat IDs/names, direct labels/options |
| TRG-12 | hawk | insert/delete/rename | Reverse relationship via wolf; flat names and direct options |
| TRG-13 | elephant | eagleIds change, callSign change, eagle JSON membership | Both selection and label directions correctly mapped |
| TRG-14 | hornet | insert/delete, trumpet change, JSON IDs | Map exact catalog table/view, label duplicates, disappear/reappear |
| TRG-15 | eaglePolicy | insert/delete/move | Policy boolean and filtered count |
| TRG-16 | eagleScore | campaign move, insert/delete, eagleId move | Campaign membership set and old/new entities |
| TRG-17 | mooseEssence | insert/delete/name | Direct entity document invalidation |
| TRG-18 | badger | ref, pelt, timestamp, membership order/duplicates | Badger document and version, both old/new refs |
| TRG-19 | preset | fox/owl/boar ID changes, delete/recreate | Selection expansion, dependency registration, filter options |
| TRG-20 | all | same-value UPDATE, irrelevant field change, zero-row DML | No unnecessary flat writes/notifications; never suppress meaningful change |
| TRG-21 | all | single statement 1, 199, 200, 201, 500, 501, 10k+ affected IDs | Correct threshold behavior if still present, statement triggers, queue/latency |
| TRG-22 | all | transaction rollback before commit | No durable flat or log/queue effect from rolled-back source write |

Use original source query and business semantics as oracle. Document any change that should be relevant but is missing from trigger conditions, changed field list, selection keys, event impact or service dependency registration. Correct all layers together.

### Worked SQL example — reference schema, isolated database only

This example uses the standalone source schema. Use a disposable fixture DB with empty queue and no concurrent Board workers. Replace prefix with unique test run identifier; adapt mandatory columns to actual schema. Do not run it on production. Rolls back source/Board rows, but sequence gaps may remain.

```sql
BEGIN;
SET LOCAL board.inline_limit='200'; -- reference only; omit if queue-only design
INSERT INTO herd.eagle(id,"featherCode","isGrazing","isTimeCritical",pelt,"reducedEntity")
VALUES ('qa-e1','qa-code1',false,false,'{}'::jsonb,'{}'::jsonb);
INSERT INTO herd.wolf(id,name,"preyIds","hawkIds")
VALUES ('qa-w1','QA Wolf',ARRAY['qa-code1']::varchar[],'{}');
SELECT eagle_id,wolf_ids,wolf_names FROM board.eagle_row WHERE eagle_id='qa-e1';
-- Expected wolf_ids contains qa-w1; wolf_names contains QA Wolf.
UPDATE herd.wolf SET "preyIds"='{}' WHERE id='qa-w1';
SELECT eagle_id,wolf_ids FROM board.eagle_row WHERE eagle_id='qa-e1';
-- Expected no qa-w1.
UPDATE herd.eagle SET "isTimeCritical"=true WHERE id='qa-e1';
SELECT eagle_id,is_time_critical FROM board.eagle_row WHERE eagle_id='qa-e1';
SELECT kind,eagle_id,operation,impact,keys,changed_fields
FROM board.change_log WHERE eagle_id='qa-e1' ORDER BY sequence;
DELETE FROM herd.eagle WHERE id='qa-e1';
SELECT count(*) FROM board.eagle_row WHERE eagle_id='qa-e1'; -- expected 0
ROLLBACK;
```

Only valid for current inline branch at small fan-out; for asynchronous architecture commit a fixture transaction and wait for actual worker, then assert final result. Do not test external async workers in a transaction that never commits.

---

# 4. Concurrency, queue durability and batch failure tests (I ONLY)

Use multiple sessions with explicit barriers and unique fixture IDs. Never rely on random timing alone. Record execution and commit order. Repeat with one and four workers and both commit orders; inspect actual isolation/locks.

| ID | Scenario | Required observation/assertion |
|---|---|---|
| CON-01 | Insert eagle concurrently with wolf membership add, both discover before other commit | Pre-fix may miss relationship; post-fix eventual correct membership without unrelated later touch |
| CON-02 | Reverse commit order; worker processes first event before second commits | Later committed relevant event repairs relationship |
| CON-03 | Same for moose/fox/otter/elephant/hawk/multi-hop relationships | Verify vulnerable relations exactly; no assumption every relation behaves the same |
| CON-04 | Concurrent add/remove/move old and new membership keys | No former relationship remains, no new relationship missed |
| CON-05 | Two independent updates to same eagle + related table changes | Latest committed source values converge; no stale overwrite |
| CON-06 | Thousands of duplicate queue rows for one eagle | Count queue rows vs distinct IDs, redundant work and locks; correct final value |
| CON-07 | Four workers claim different rows for same eagle | No lost entries; bounded useful progress; measure waits |
| CON-08 | Opposite multi-call order for eagle A/B | Detect deadlocks and recovery; no infinite loops/source corruption |
| QUE-01 | Claim then crash before sync | Claimed work remains durable and available after rollback |
| QUE-02 | Crash after flat write before queue deletion/commit | Entire work transaction rolls back; no lost claimed work |
| QUE-03 | Crash after commit | Flat/log/ack all committed; no unexplained lost work |
| QUE-04 | New queue entry arrives while older row is being processed | New entry survives deletion of claimed IDs only |
| QUE-05 | Force ordinary SQL error on one eligible row in clone | Healthy rows proceed; bad row remains with visible failure |
| QUE-06 | Force timeout/cancel on batch (small timeout on clone; deliberately blocked lock) | Whole failed transaction rolls back; retry strategy isolates healthy work; no lost rows |
| QUE-07 | 500 claimed, 499 success, backlog remains | Worker continues productive work instead of waiting unnecessarily |
| QUE-08 | Sustained fresh queue fills every batch while failed entry exists | Failed entry receives fair processing opportunities |
| QUE-09 | Permanently failing entry, healthy events continuously arrive | No busy-loop and no starvation of healthy work; visible unresolved failure |
| QUE-10 | Restart worker, pod outage and DB outage | Durable backlog survives, resumes automatically within accepted freshness objective |
| QUE-11 | 0/1/499/500/501/10k queue rows; empty queue | Correct claimed/success/failure counts; no unnecessary delay or spin |
| QUE-12 | Rollback source transaction that inserted durable work | No committed queue entry from rolled-back source write |
| QUE-13 | Inline sync failure / source statement timeout | Determine source rollback vs durable fallback; source business write not silently accepted with missed event |
| QUE-14 | Sustained arrival above drain capacity | Backlog growth detected; no false healthy claim; documented overload behavior |

### Deterministic concurrent relationship test (reference branch)

Prepare disposable DB with no fixture records; use two independent sessions, no workers initially if studying old inline race. Use unique IDs. Pause between steps so each statement has executed but neither transaction commits. If locking prevents this schedule, record blocking evidence and adapt the test; do not force an unsafe bypass.

Session A:
```sql
BEGIN;
INSERT INTO herd.eagle(id,"featherCode","isGrazing","isTimeCritical",pelt,"reducedEntity")
VALUES ('qa-race-e','qa-race-code',false,false,'{}','{}');
-- Wait before committing.
```
Session B:
```sql
BEGIN;
INSERT INTO herd.wolf(id,name,"preyIds","hawkIds")
VALUES ('qa-race-w','QA race',ARRAY['qa-race-code']::varchar[],'{}');
-- Wait before committing.
```
Commit A and B in controlled order. Start actual worker and wait for work to drain, then independently verify:
```sql
SELECT e.id,w.id AS expected_wolf
FROM herd.eagle e JOIN herd.wolf w
ON w."preyIds" @> ARRAY[e."featherCode"]::varchar[]
WHERE e.id='qa-race-e';
SELECT eagle_id,wolf_ids FROM board.eagle_row WHERE eagle_id='qa-race-e';
SELECT count(*) FROM board.eagle_sync_queue WHERE eagle_id='qa-race-e';
```
Passing corrected system: qa-race-w appears in flat membership without manual rebuild or unrelated touch. An empty queue with missing wolf is FAIL. Repeat with reverse commit order, then worker running between commits; adapt to source-key queue design and inspect its entries as well.

### Queue diagnostics (R/H)

```sql
SELECT count(*) AS rows, count(DISTINCT eagle_id) AS distinct_eagles,
       count(*) FILTER (WHERE failed_attempts>0) AS failed_rows,
       min(queued_at) AS oldest, min(queued_at) FILTER (WHERE failed_attempts>0) AS oldest_failed,
       max(failed_attempts) AS max_failed_attempts
FROM board.eagle_sync_queue;
SELECT eagle_id,count(*) AS pending_rows,max(failed_attempts) AS attempts
FROM board.eagle_sync_queue GROUP BY eagle_id ORDER BY pending_rows DESC LIMIT 20;
```

Exact counts and distinct scans can be expensive; sample at appropriate intervals and record timing. For changed queue schema adapt dimensions. Do not conflate insertion timestamp (reference uses transaction start) with commit time. Measure source commit to claim/flat commit independently. Compare queue query plans for fresh and failed work, especially if older failed entries grow. Investigate eligibility/fairness and timeout recovery before adding arbitrary retry delay or index.

---

# 5. Source replacement, replication and schema change (I/D)

| ID | Scenario | Required verification |
|---|---|---|
| REP-01 | Full actual source table replacement with added, removed, modified, unchanged rows | Old/new source table OIDs, trigger/index installation, complete Board reconciliation, notifications |
| REP-02 | Independently replace multiple related tables in both orders | No lost relationships; define consistent publication/repair boundary |
| REP-03 | Source changes during stage/swap if supported | Durable changes not lost; correct cutover locking |
| REP-04 | Worker running / queue has old-key entries at swap | Correct new source resolution, deleted IDs, old/new keys |
| REP-05 | Fail during replacement before and after switch | Actual source rollback/recovery; no stale trigger attachment or falsely ready Board |
| REP-06 | Actual replication mode/bulk writer | Expected trigger firing, correct role/permissions, source write latency |
| REP-07 | TRUNCATE only if actually supported/used | Correct reconciliation; otherwise explicitly unsupported (do not add unused infrastructure) |
| REP-08 | Add/remove/rename/type-change required source field in clone | Intended forward migration or explicit failure; no silent wrong mapping |
| REP-09 | Direct-source labels/options change with no flat row diff at replacement | All direct consumers invalidated, not just entity document subscriptions |

Record table OIDs and catalog manifest before/after. `CREATE TABLE ... LIKE` and name swaps do not establish that triggers follow the new table. Verify actual production process and integrate corrections at the controlled swap boundary. Compare independent oracle on all new/removed/changed IDs. Perform read-only checks in real environment after approved replacement, and verify all pods converge. Never simulate replacement on production.

---

# 6. Change log, notification, read consistency and recovery

| ID | Env | Scenario | Pass |
|---|---|---|---|
| LOG-01 | I | Two transactions acquire log sequence IDs, commit in reverse order | Every newly visible committed event observed despite sequence ordering |
| LOG-02 | I | Rollback logged source transaction | No committed notification for rolled-back change |
| LOG-03 | I | One listener throws; next poll retries | No skipped relevant range; duplicate delivery harmless |
| LOG-04 | I | Pause monitor, expire unread events via actual cleanup on clone | Missed-change detection invalidates every active query and watched entity, polling resumes |
| LOG-05 | I | Older cleanup watermark, active long transaction | No missed late commit; conservative invalidation understood |
| LOG-06 | I | Invalid kind/operation/impact injected on clone | Constraint rejects or controlled explicit recovery; no indefinite poison poll or silent skip |
| LOG-07 | I | Massive visible range after interruption | Measure query/read/deserialize/processing time, RSS, timeout; no perpetual stuck range |
| LOG-08 | I/M | Sustained high event rate + all cleanup workers | Cleanup keeps up, index/table bloat and singleton watermark contention monitored |
| LOG-09 | I | Replica lags, then catches up | Previous complete results retained, new result not prematurely stale; correct required WAL |
| LOG-10 | I | Primary/replica failover as supported by topology | Correct history detection, restart/recovery and no cross-history result misuse |
| LOG-11 | I | Direct source changes without flat change (entity-only/labels) | Correct notification and client refresh |
| LOG-12 | I | All active query types under missed changes | Board/count/filter options/entities invalidated, new baseline established |
| LOG-13 | I | Rolling deployment with old/new app and migration event codes | Compatible record contract or explicit coordinated rollout; no poison event |
| LOG-14 | I | Worker queue eventually correct but monitor delayed | Measure flat commit -> each pod -> client; no lost invalidation |

Reference code uses transaction-visibility positions, not sequence-only cursor. Preserve this guarantee if paging/recovery is changed. Do not manually advance cursor or delete unknown log rows to hide errors. Cleanup uses retention timestamps and watermark; verify long transaction semantics. Test actual connection routing, PgBouncer mode and WAL roles; check whether physical session assumptions really hold.

```sql
-- R/H bounded operational inventory
SELECT kind,operation,impact,count(*) FROM board.change_log
WHERE changed_at >= now()-interval '10 minutes'
GROUP BY 1,2,3 ORDER BY 1,2,3;
SELECT * FROM board.change_log_cleanup;
SELECT last_autovacuum,last_analyze,n_live_tup,n_dead_tup,total_size
FROM (SELECT last_autovacuum,last_analyze,n_live_tup,n_dead_tup,
 pg_total_relation_size(relid) AS total_size
 FROM pg_stat_user_tables WHERE schemaname='board') AS s;
-- primary / standby respectively:
SELECT pg_current_wal_insert_lsn(),pg_current_wal_flush_lsn(); -- primary
SELECT pg_last_wal_receive_lsn(),pg_last_wal_replay_lsn(),
       pg_last_xact_replay_timestamp(); -- standby
```

WAL positions comparable only on matching database history/timeline. Last replay timestamp age can be misleading on idle systems. Validate actual observed commit-to-visible lag using correlated fixture timestamps, not replay timestamp alone. Never reset statistics globally as part of this runbook.

# 7. Correctness of the complete Board result and actual serving path

## 7.1 Database gates — improve the existing gate, don't blindly trust it

The reference has `db/checks/board-deployment-gate.sql` and `db/checks/board-expected-triggers.sql`. Run the former only in integration: it calls `board.count_stale_rows`, which performs sync writes inside rollback-based checks. Its G8 is a self-comparison and cannot establish business mapping correctness.

| Existing gate | Additional requirement / correction |
|---|---|
| G1 objects exist | Compare installed signatures, definitions, schemas, columns, constraints, owner/grants and exact migration history, not existence only |
| G2 no-op guard | Behavior test with actual unchanged rows and meaningful field change; text match on function definition is insufficient |
| G3 ENABLE ALWAYS | Can pass with zero triggers; require exact expected count and identity, transition tables and event/function arguments |
| G4 no invalid/unready indexes | Does not detect absent or wrong indexes; compare intended definitions, uniqueness, opclass, predicate and actual execution plans |
| G5 missing/extra rows | Run at a controlled consistent checkpoint after drain; also compare IDs against independent source query |
| G6 direct field equality | Check every direct field, null semantics and types, and do not rely on inner join to catch missing rows |
| G7 queue empty | Require empty during a controlled quiescent drain. In live operation evaluate oldest work, throughput, failures and convergence instead |
| G8 fresh-sync parity | Use independent oracle per source relationship, never only the same sync implementation |

```bash
# Integration only, after source writes stop and queue has drained:
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/checks/board-expected-triggers.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/checks/board-deployment-gate.sql
```

The first query must return zero problems and the exact expected trigger population must exist (reference 19 combinations × 3 events = 57; actual count from corrected dependency matrix). The second emits a JSON gate report; a successful psql exit is NOT sufficient. Parse every gate, require each expected gate present exactly once and `passed=true` (NULL is not pass). Ensure the gate fails CI/deployment readiness on a missing or false result; never conceal defects by excluding mismatched rows.

```sql
-- H: bounded integration first; verify definitions before running anywhere.
SELECT * FROM board.missing_and_leftover_rows();
SELECT * FROM board.health;
```

## 7.2 Independent correctness tests (integration)

Build expected values directly from authoritative source data using separate simple queries and fixture assertions. For each affected ID, compare exact normalized field values, membership, status, group path, counts, sort keys, options and detail results. Compare arrays as ordered arrays or membership sets according to the real contract (never normalize away meaningful order). Use NULL-safe comparison. At a quiescent checkpoint use a consistent read to avoid false discrepancies caused by concurrent writes. Record all mismatched field names and IDs in sanitized artifacts. A matching count alone is not sufficient.

| ID | Scenario | Required result |
|---|---|---|
| BRD-01 | Every direct and derived flat field for representative and edge case fixtures | Zero differences from independent expected values |
| BRD-02 | Full dataset ID and row equality after initial build | Zero missing, extra or duplicate logical IDs; all relevant fields correct |
| BRD-03 | Every source relationship mutated one at a time | Each dependent field and consumer updates, including removal of old membership |
| BRD-04 | Null, empty arrays, duplicates, dangling IDs, changed business key, non-ASCII, leading zero, enum/status and type limits | Correct business behavior or explicit validation, never silent omission |
| BRD-05 | Each individual filter and pairwise/interacting filters | Exact expected IDs, null and blocked state semantics |
| BRD-06 | Each group-by field and supported combinations | Correct group tree, counts, leaf membership, deterministic group traversal |
| BRD-07 | Every supported sort and ties, nulls, textual vs numeric values | Exact comparator behavior with stable tie-breaker |
| BRD-08 | 0, 1, 499, 500, 9,999, 10,000, 10,001+ matches | Cap and group counts correct: group all matches, sort within leaf, include first 10,000 across deterministic traversal |
| BRD-09 | Labels, filter options, closed-board count, direct-source-only update | Correct live invalidations even if flat row values did not change |
| BRD-10 | Entity details/cards, map ID selection and reduced field fetch | Correct ID namespace, version and selected fields, including source-only changes |
| BRD-11 | Bank each ID-list kind, combinations and mission-order-only | Compare actual original behavior; correct namespace, no unsupported kind silently invented |
| BRD-12 | Hasura GraphQL integration using real roles | Valid tracked relationships and permissions; explicit forbidden operations rejected, no unauthorized data exposure |
| BRD-13 | Multi-pod subscriptions, stale replica and delayed worker | Each active consumer converges to latest committed state; previous complete board remains until new complete result available |
| BRD-14 | Repeat identical query and repeated no-op changes | Stable ordering and result, no unnecessary DB/WS updates |
| BRD-15 | Continuous writes then quiesce | No missed final updates; queue drains, independent full comparison zero mismatches |
| BRD-16 | Move an item across two groups while other relations change | Removal from old group and addition in new group; correct full/included totals |
| BRD-17 | Application startup while database init/repair is running or failed | No partial Board results; failure visible; deployment not declared ready prematurely |

Test every mapped field and supported relationship, not just one happy path per table. Add actual mapping tests to existing appropriate test files if existing coverage is insufficient. Keep tests readable and fixtures minimal, and retain explicit expected values separately from implementation SQL.

# 8. Measurement and bottleneck investigation

## 8.1 What to measure

Record a baseline before enabling Board triggers in an isolated equivalent environment; then measure enabled triggers + worker disabled briefly to isolate enqueue overhead, enabled triggers + worker normally running, and fully loaded app. Do not toggle live replication/production triggers. Keep data, write distribution, indexes, CPU/RAM and concurrency constant between runs. Use real representative cardinality/skew; synthetic uniformly random rows alone are inadequate.

| Metric | Measure / evidence |
|---|---|
| Installation | Wall time of every migration, statement and initial rebuild; row counts, lock wait and longest blocking session; index build duration |
| Source writer cost | Commit latency p50/p95/p99/max, TPS, affected source rows, transaction aborts/lock waits; difference with triggers |
| Discovery | Fan-out distribution (affected IDs per source statement), distinct IDs, scan rows, buffer hits/reads, discovery duration |
| Queue | Pending rows and distinct IDs or keys, oldest age, arrival/drain rate, retry and failures; per-key hot spot and age while new work coalesces |
| Worker | Claim wait, batch size, distinct IDs, compute/upsert duration, no-op vs changed rows, number of batches/cycle, commit cost |
| Log | Rows per source change vs actual flat changes; lag per pod; cleanup duration, retention completeness and size |
| Database | CPU, IO, temp spill, WAL bytes/sec, table/index growth, dead/live tuples, vacuum/analyze, replica replay lag, active/idle connections |
| Client-facing latency | Source commit to flat commit, pod notification, query complete and client visible result; p50/p95/p99/max, missed probes |
| Read efficiency | Query latency and rows/bytes returned for board, count, filter options, detail, map; shared-query effectiveness |
| Recovery | Outage duration, peak work/age, time to drain, convergence after restart/retry/repair; failed items visibly actionable |

Where no instrumentation exists, use controlled fixtures with unique correlation values and log timings at existing boundaries. Avoid high-cardinality production metric labels (entity IDs or query text). Use synchronized clocks; `now()` is transaction-start time, not commit time; record client observed commit acknowledgment separately and document uncertainty. Use actual committed results, not enqueue or BEGIN time, as source truth.

For each probe record this timeline (missing stages = instrumentation gap, not 0ms):

| Probe ID | Source write start | Commit acknowledged | Queue visible | Worker claim | Flat commit visible | Monitor detects per pod | Query complete | Client visible |
|---|---|---|---|---|---|---|---|---|

Separate discovery duration, queue wait, compute, DB commit, monitor polling, replica wait and client rendering. Do not subtract timestamps from unsynchronized clocks. A background worker interval or batch size is not an end-to-end freshness guarantee.

## 8.2 Safe operational diagnostics

```sql
-- R: connection budget (each primary/replica independently)
SHOW max_connections;
SHOW superuser_reserved_connections;
SELECT application_name,state,count(*) FROM pg_stat_activity
WHERE backend_type='client backend' GROUP BY 1,2 ORDER BY 3 DESC;
SELECT wait_event_type,wait_event,count(*) FROM pg_stat_activity
WHERE state='active' GROUP BY 1,2 ORDER BY 3 DESC;
SELECT numbackends,xact_commit,xact_rollback,blks_read,blks_hit,
       temp_files,temp_bytes,deadlocks,stats_reset
FROM pg_stat_database WHERE datname=current_database();

-- R: table footprint and maintenance indicators, not exact counts
SELECT schemaname,relname,n_live_tup,n_dead_tup,seq_scan,idx_scan,
       n_tup_ins,n_tup_upd,n_tup_del,n_tup_hot_upd,
       last_autovacuum,last_autoanalyze,
       pg_size_pretty(pg_total_relation_size(relid)) AS total_size
FROM pg_stat_user_tables
WHERE schemaname IN ('board','herd','zoo') ORDER BY pg_total_relation_size(relid) DESC;

-- R: index footprint and usage; low usage alone does not justify deletion
SELECT schemaname,relname,indexrelname,idx_scan,idx_tup_read,idx_tup_fetch,
       pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE schemaname IN ('board','herd','zoo') ORDER BY pg_relation_size(indexrelid) DESC;
```

Use deltas over a known observation window, not cumulative totals as rates. Record stats resets and server restarts. If pg_stat_statements is already available, compare calls, total/mean execution time, buffers, temp writes and WAL where supported by the actual version; don't reset global statistics or export unredacted query texts. Use EXPLAIN (ANALYZE, BUFFERS, WAL, SETTINGS) on actual representative write/discovery/worker statements only in integration (adapt options to installed version). Analyze source writer, queue claim, source join/aggregation, sync upsert, cleanup and each query family separately. Capture estimated vs actual rows, loops, sort/hash spill, scan cost and wait time; do not assume sequential scans or concurrent indexes are inherently wrong.

Budget actual service pools per pod, per database, read/write/monitor pools, Hasura, replication, other services, maintenance, rollout overlap and reserved slots. Verify real values via DB sessions rather than assuming one pool per service. A pool cap is not a DB-wide cap. Measure starvation and acquisition wait as well as connections; hold if total planned demand can exhaust usable capacity without demonstrated safe behavior.

## 8.3 Workload matrix

| ID | Workload | Questions to answer |
|---|---|---|
| PERF-01 | Small clean install, realistic empty-to-full source dataset, high-volume install | Which exact operation dominates initialization and why? |
| PERF-02 | Single insert/update/delete per source relation | Source write overhead + end-to-end latency by relation |
| PERF-03 | 1, 10, 100, 1,000+ changes distributed across IDs | Scaling, fan-out, batching and WAL |
| PERF-04 | Many writers updating same entity or same relation key | Contention, deduplication, stale overwrite, lost work, hot-key starvation |
| PERF-05 | Large parent/group change affecting 500/10k+ IDs | Inline discovery cost, queue age, convergence, blocking |
| PERF-06 | Bulk update, bulk delete, full source replacement | Transaction cost, triggers reinstallation, rebuild time and complete result |
| PERF-07 | Normal steady replication, observed burst, 2×/higher stress | Sustainable arrival rate and headroom; backlog drain after burst |
| PERF-08 | Jobs overlapping (worker, cleanup, rebuild, application reads) | Contention and missed updates; no unbounded resource growth |
| PERF-09 | Board selection 500 through 10k, light/heavy grouping, filters, sort | Initial and refresh query bottleneck; exact counts and ordering |
| PERF-10 | Details window, concurrent map fetch and filter options + board refresh | Resource contention, payload size and user-visible lag |
| PERF-11 | Shared identical boards vs distinct boards, rapid open/close | Query sharing benefit and CPU/memory/connection usage |
| PERF-12 | Four pods under realistic expected load, rolling deployment | Pool budget, distributed convergence, service availability |
| PERF-13 | One of four pods remains, with agreed degraded user/load target | Recovery, capacity bottleneck and correctness under pressure |
| PERF-14 | Long-duration soak and controlled outage followed by recovery | Queue/log/index bloat, memory growth, retries and drain time |
| PERF-15 | Retry/failure and lock pressure during high workload | Work preserved and eventually retried; failure not silently swallowed |

Test empty, small, normal and worst credible fan-out including combinations of many source changes affecting a single entity. Measure completed useful distinct entity refreshes per second, not just queue rows removed. Sustainable capacity means arrival rate below actual service capacity with bounded age under representative sustained load, plus acceptable recovery from peaks.

## 8.4 Existing service and k6 instrumentation

Reference metric names (verify actual names and labels on target branch):

- `eagles_bff_process_peak_rss_bytes`
- `eagles_bff_board_query_fetch_duration_seconds`
- `eagles_bff_entity_version_fetch_duration_seconds`
- `eagles_bff_database_change_poll_duration_seconds`
- `eagles_bff_database_change_polls_total`

Inspect existing logs and dashboards. Add narrowly scoped measurements if a critical stage cannot be observed; don't create redundant metric systems. Record worker backlog, retries and failure reason separately. Monitor RSS plus CPU, pod OOM/restarts and throttling; process peak RSS is not current memory.

Reference workload `loadtest/k6/board-load.js` provides first-paint, board errors, options, details/map, WS bytes and message count, probe missed/write errors and board/feed latency. Use existing campaign scripts/catalog generator and injector, not a made-up production address.

```bash
# Authorized integration only; supply actual catalog folder, endpoints and injector.
# PROBE=0 for read-only baseline. PROBE=1 writes via test injector.
SYSTEM=after USERS=10 BOARDS=5 DURATION_S=90 LIMIT=500 PROBE=0 \
CATALOG_DIR="$TEST_CATALOG_DIR" WS_URL="$TEST_WS_URL" HTTP_URL="$TEST_HTTP_URL" \
k6 run loadtest/k6/board-load.js
# Set and verify the three TEST_* environment variables before running.
```

Repeat with LIMIT=10000, DETAILS=1, MAP=1, SEARCH=1 and configured group/filter/sort cases; run individually and combined. Use supported GROUPING/FILTERS/SORT values from catalog implementation. Then enable PROBE=1 with correct INJECTOR for controlled source writes. Verify probe truly exercises an actual source trigger path rather than directly mutating flat data. Extend existing fixture/probe narrowly if coverage missing.

Read k6 thresholds: reference defaults first-paint p95 < 5s and probe board refresh p95 < 2s with zero reported missed/write errors; these are existing test defaults, NOT ratified production SLOs or evidence of performance. Also inspect tail latency, sample counts, all expected boards painted and semantic correctness; low latency on empty results is a failure.

Previous planning target: 4 pods × ~1,000 concurrent users × up to 10 boards (40k open boards) with 200m CPU / 500Mi RAM per pod; verify current deployment constraints and target, ramp gradually, separately evaluate one-pod degraded operation. Do not immediately launch full load against shared environments. Run k6 + DB telemetry + service logs + Chrome DevTools where client painting matters. Distinguish first network response vs complete rendered board.

## 8.5 Acceptance targets — fill before load results are interpreted

| Gate | Required target |
|---|---|
| Data mismatches at coordinated checkpoint | 0 |
| Missed committed final-state updates or unexpected extra membership | 0 |
| Missing/wrong required triggers, indexes, schema contracts | 0 |
| Unhandled worker errors / silently lost work | 0 |
| Source commit latency increase, p95/p99/max | Agree budget with source owners |
| Initial install duration and max blocking | Agree release window and lock budget |
| Commit → client visibility p95/p99/max | Agree normal and burst SLO; capture each stage |
| Queue age, sustainable arrival rate, drain time | Agree maximum age/peak and recovery window |
| Replica visibility, monitor recovery | Agree expected lag/recovery target |
| DB connections/CPU/IO/WAL and pod memory | Agree limits/headroom for deployment and failure topology |
| First paint, refresh, filter options and detail latency | Confirm existing k6 targets or revise explicitly |

No production approval merely because a chosen threshold was configured. Actual measured evidence must meet that threshold under the documented workload. If targets missing, report HOLD for performance readiness, not a false pass.

# 9. Deployment, ongoing verification and GO/HOLD decision

## 9.1 Execute in order

| Stage | Required actions |
|---|---|
| Local/disposable | Complete mappings, independent oracle, clean install + rollback and reapply; catalog checks; run all trigger scenarios; validate metadata and permissions |
| Integration | Actual schema and replication flow; full corrected migration rehearsal; data verification; deterministic concurrency, crash/retry, replacement, monitor/WAL tests; small and realistic workloads |
| Pre-production | Equivalent dataset/cardinality (sanitized), versions, roles, indexes, Hasura and topology; rehearsal with actual deploy commands; capacity/burst/soak; test failure/recovery and rollout timing |
| Production preflight | Read-only approved catalog/role/version/migration/metadata status, capacity, lock/replication health, backup and tested recovery plan, release schedule and owners |
| Production rollout | Authorized release operator applies migrations/metadata in verified order; track each migration, initial build, trigger attachment, queue worker and readiness; stop and notify on error |
| Production after release | Read-only checks and observed real changes, queue oldest age, log lag per pod, DB and client metrics, errors/alerts; compare baseline; no destructive/injected test data |

Confirm whether current Hasura SQL migration runner allows transaction control; use actual verified compatible ordering of DDL, initialization and any operation requiring non-transactional execution. Keep initial install fully rollbackable per approved design unless a specific change is explicitly approved. Do not switch to nontransactional concurrent indexes by default. A rollback rehearsal must confirm what persists in both PostgreSQL and metadata migration state; separate database connectors are not assumed atomic. If actual source swaps whole tables, require a safe coordinated reattachment/rebuild protocol verified for each source independently.

## 9.2 Production checklists

**Blocking correctness and deployment gates** (all required):

- [ ] Every source-to-Board field and runtime dependency mapped against actual source evidence; confirmed defects corrected and retested.
- [ ] Every relationship direction, ID namespace, cardinality, join predicate, null handling, enum/type, default, constraint and index definition correct.
- [ ] Every Hasura tracked table, relationship, role permission, source and metadata path reconciled; no accidental exposure or inconsistency.
- [ ] All migration up/down commands and the initial install proven on actual-equivalent database; intentional limitations documented.
- [ ] Required installed triggers, exact events/arguments/transition tables, table replacement reattachment and repair proven.
- [ ] Independent source-vs-Board result comparison zero mismatches, including full initial build, updates and deletes.
- [ ] Deterministic concurrency tests reproduce/resolve source relationship race, queue claim/ack race, stale overwrites and rollback behavior.
- [ ] Worker crash/restart/retry and multi-worker tests show preserved work, eventual convergence and visible failures.
- [ ] Change log polling, late commits, cleanup, missed-changes recovery, WAL and replica consistency verified for every active pod.
- [ ] Initial/ongoing writes and queue drain not silently lost; old complete result remains until new complete result ready.
- [ ] Appropriate business parity for filtering, grouping, sorting, map, details, options, bank and count.
- [ ] Initialization, batch latency, high fan-out, source writer overhead and backlog meet approved limits.
- [ ] Verified connection budget and CPU/RAM/WAL headroom, 4-pod topology and agreed degraded 1-pod workload.
- [ ] Alerts and operational procedure demonstrated; recovery owner, automatic behavior, stop criteria and escalation documented.
- [ ] Production rollout sequence and rollback/recovery plan signed off and rehearsed; no unauthorized live mutations.

**Decision policy:** GO only if all critical correctness and operational checks passed with recorded evidence and all agreed capacity targets met. HOLD for any lost update, incorrect mapping, missing relation, silent failure, ambiguous coverage, unsafe migration or unresolved production-critical unknown. Label optional performance improvements separately and don't block release on speculative micro-optimizations if requirements and headroom are met.

## 9.3 What to return from the correction assignment

Organize evidence outside core migration SQL, keeping migrations readable and narrowly scoped:

- `mapping-matrix`: one row per actual field/expression, all source relations including derived and direct runtime reads; type/join/constraint/index/trigger/Hasura evidence.
- `migration-inventory`: actual versions and migration order, exact up/down and metadata behavior, install timing, failure exercise.
- `trigger-matrix`: event × table × changed field/dependency × affected IDs × actual outcome. Include old/new identities and replacements.
- `test-results`: each ID from this runbook, exact fixture/command, expected/observed, pass/fail/blocked, rerun and evidence.
- `performance-results`: datasets, runs, commands, raw sanitized metrics, plans, latency distributions, baseline/delta and bottleneck attribution.
- `corrections`: exact files and changed SQL/YAML/runtime code; rationale, source evidence and before/after proof. Do not just add TODOs for known defects.
- `remaining-decisions`: only genuinely unresolved mappings/requirements; consequences, recommendation and who must confirm.
- `release-verdict`: GO/HOLD, evidence summary, release/rollback/monitor procedure and remaining risks.

The output must enable a reviewer to follow each mapping from the original source table/column and business behavior through the actual SQL join and stored Board column, trigger dependency, queue, change log, consumer and rendered result. Fix what is proven wrong; don't increase architectural complexity or introduce an index unless correctness or measured workload justifies it.

# Appendix A. Exhaustive reference flat-field inventory for mapping correction

This is the actual *standalone reference* mapping extracted from `db/board/10-board-tables.sql` and `11-board-row-sync.sql`, not a claim that production names/types match. Copy each individual field into the actual mapping matrix in §1.2, including changes from the synthetic identifier and type. Each row must be traced to actual business behavior, every dependency, correct joins and original query. Review extra actual fields not listed here too. All columns are nullable unless noted; arrays in this table are NOT NULL DEFAULT '{}'.

| Flat column | Reference SQL type | Reference mapping / computation |
|---|---|---|
| eagle_id | text PK | eagle.id |
| moose_id | text | eagle.mooseId |
| fox_id | text | fox.id resolved by fox.denId = eagle.foxId |
| fox_owl_id | text | fox.owlId; no owl join in flat computation |
| fox_boar_id | text | fox.boarId |
| otter_id | text | eagle.otterId |
| wolf_ids | text[] | Distinct wolf.id, ordered by ID; wolf.preyIds contains featherCode |
| hawk_ids | text[] | Distinct non-null hawk membership IDs from matched wolves, including absent hawk catalog records |
| elephant_ids | text[] | Distinct elephant.id whose eagleIds contains eagle.id |
| hornet_ids | text[] | Distinct IDs listed in eagle.hornetIds JSON, ordered by ID |
| campaign_ids | int[] | Distinct ordered eagleScore.campaignId by eagleId |
| has_policy | boolean NN default false | EXISTS eaglePolicy by eagleId |
| moose_exists | boolean NN default false | Joined moose.id IS NOT NULL |
| moose_has_partner | boolean | moose.hasPartner |
| is_grazing | boolean NN | eagle.isGrazing |
| is_alternative | boolean | eagle.isAlternative |
| is_time_critical | boolean NN | eagle.isTimeCritical |
| trail_step_number | text | eagle.trailStepNumber; verify textual sort |
| grove_rank | int | eagle.groveRank |
| reserve_rank | int | eagle.reserveRank |
| latest_event_at | timestamptz | eagle.latestEventAt; verify actual source type and sort |
| trail_step | text | eagle.trailStep |
| role_and_step | text | eagle.roleAndStep |
| tether_status | text | eagle.tetherStatus |
| tangle_reason | text | eagle.tangleReason |
| clan | text | eagle.clan |
| chosen_wolves_status | text | eagle.chosenWolvesStatus |
| fang | text | eagle.fang |
| tangle | text | eagle.tangle |
| hunt_status | text | eagle.huntStatus |
| approval_a | text | eagle.approvalA |
| approval_b | text | eagle.approvalB |
| approval_c | text | eagle.approvalC |
| method | text | eagle.method |
| coordination_status | text | eagle.coordinationStatus |
| remark | text | eagle.remark |
| moose_is_blocked | text | moose.isBlocked; verify actual enum/string/null semantics |
| moose_code | text | moose.code |
| fox_name | text | fox.name |
| owl_call | text | fox.owlCall (not owl.name) |
| boar_name | text | boar.name resolved via fox.boarId |
| moose_meadow | text | moose.meadow |
| moose_bite_cause | text | moose.biteCause |
| otter_name | text | otter.name |
| wolf_names | text[] | Distinct ordered wolf.name |
| hawk_names | text[] | Distinct ordered non-null hawk.name resolved via wolf.hawkIds |
| hornet_trumpets | text[] | Non-null trumpet per listed distinct hornet ID in ID order; duplicate trumpet values across different IDs retained |
| elephant_call_signs | text[] | Distinct ordered non-null elephant.callSign by eagle.elephantIds JSON membership (different direction from elephant_ids) |
| moose_location | geometry(Point,4326) | moose.location |

Mandatory special cases: verify owl_call is copied from the correct source, separate elephant label/selection direction, hawk ID vs catalog existence, duplicate hornet labels, fox denId vs primary ID, nullable moose flags, case-sensitive status types, and source timestamp vs textual sort. Do not infer mapping from similar names. Validate any intentionally removed fields (e.g. meadow_seq, feather_code, link_status) vs actual consumers: a field removed from the flat row may still be required for joins or entity documents.

## Appendix B. Remaining Board table/type and metadata inventory

The reference has four persisted Board tables:

| Table | Columns and reference types |
|---|---|
| board.eagle_row | All fields in Appendix A |
| board.change_log | sequence bigserial PK; kind smallint NN; eagle_id text NN; operation char(1) NN; keys text[] NN; transaction_id xid8 NN default pg_current_xact_id(); changed_at timestamptz NN default now(); impact smallint NN default 3; changed_fields text[]; source_table text |
| board.change_log_cleanup | only_row boolean PK default true CHECK (only_row); highest_deleted_transaction_id bigint NN default 0 |
| board.eagle_sync_queue | id bigserial PK; eagle_id text NN; queued_at timestamptz NN default now(); failed_attempts int NN default 0 |

Check exact constraints, generated sequences/defaults, singleton watermark initialization and ownership, IDs vs business keys, nullable vs missing fields, retention/cleanup and operation/kind/impact contracts with service. The reference append-only queue is ID-based; the corrected after-commit discovery approach may need a different work representation. Document and verify the corrected contract; do not mistakenly import the alternate branch or require its schema.

Metadata inventory from reference `hasura/metadata/databases/default/tables/`: `tables.yaml` includes `board_change_log.yaml`, `board_change_log_cleanup.yaml`, `board_eagle_row.yaml`, `board_eagle_sync_queue.yaml`. Reference table YAMLs track objects; they do not prove that production needs all objects exposed or has correct permissions and relationships. Inspect actual Hasura metadata and existing source tables before merging. Validate generated GraphQL schema, role/column/row permissions, object/array relationships (including manual mappings, actual FK or non-FK relationship), remote relationships/event triggers if applicable, naming and types, and service direct SQL access separately. Internal queue/log/watermark must not become client-accessible merely due to tracking. Do not add Hasura relationships where the application uses direct SQL and no GraphQL relationship is needed; ensure existing relationships elsewhere remain intact.

For every source actual table, verify primary key and any source replacement protocol, actual column types/defaults, membership arrays/JSON, constraints, indexes and grants, regardless of whether the source originates from an ordinary table, view, materialized view or replication process. Source-only tables and columns used by runtime must get the same evidence as flat columns.

