HERD — CONSOLIDATED SQL AND HASURA MIGRATION SAFETY INVESTIGATION
Read-only review | PostgreSQL 14 documentation baseline | Evidence-first

1. OBJECTIVE AND SCOPE

Produce one precise, evidence-backed review of general SQL portability, migration packaging, transaction compatibility, destructive operations, rollback safety and metadata validation. Distinguish actual defects from valid SQL that merely has execution-context requirements. This is a review, not an instruction to implement or deploy the underlying operational application.

Use Herd terminology only. Do not reproduce original identifiers, source mappings, confidential infrastructure details, real database measurements or record values. Do not reverse anonymization. Keep all investigation output private and outside public Git history.

Do not reconstruct, correct, optimize or generate the application's domain-specific joins, relationships, triggers, derived-data calculations, change detection, notification routing, synchronization, operational permissions or deployable metadata. Those are outside this review. Do not use another agent to perform excluded work. General PostgreSQL and Hasura examples, if necessary, must use an independent fictional library catalog (books and publishers), not renamed application objects.

No connection to the actual database, no SQL execution against it, no migrations, no rebuild, no benchmarks, no configuration changes, no remote push. Do not alter files during this review. Report what is known and what is not known.

2. BASELINE AND PROVENANCE

The current inspected archive is:
board-work2-hornet-catalog-view-and-build-fixes (1).zip

It contains 7 core initialization SQL files, 8 core board SQL files, 3 SQL check files and 1 seed SQL file. There are zero up.sql/down.sql migration files in this archive. Its two YAML files are load-test configuration files, not verified Hasura metadata. This proves absence from this archive only; it does not prove absence from any other repository or deployed instance.

The structural report supplied in photographs describes repository declarations, not a newly verified live database catalog. The older size inventory contains historical observations and local reconstructed definitions, not a current measurement of the installed system. Do not turn these into live facts, migration prerequisites or a complete external structural specification.

The current local implementation, the historical reference, approved design decisions and the installed external schema are separate sources with separate provenance. Do not treat an old reference as authority to restore previously removed objects or redesign accepted behavior.

3. EVIDENCE STANDARD — MANDATORY

For each finding record:
- Finding ID.
- File and exact line number or range, plus content digest or revision.
- The smallest non-sensitive observation that proves the finding.
- Applicable PostgreSQL or Hasura rule and documentation link.
- The condition under which the problem actually occurs.
- What the evidence does NOT prove.
- Classification and severity, with justification.
- General safety principle or independently required approval.
- Whether static evidence is sufficient or further verification is necessary.

Use these classifications:
CONFIRMED_CODE_FACT: directly observed in the archive.
CONFIRMED_GENERAL_INCOMPATIBILITY: a documented tool/language rule makes a particular use invalid.
CONDITIONAL_RISK: depends on execution context, privileges, ownership or installed state.
MISSING_EVIDENCE: unavailable authoritative information.
VALID_AS_WRITTEN: do not propose a change solely because the construct looks unusual.
OUT_OF_SCOPE: application-specific logic or deployment implementation.

A line of code is evidence that a construct exists, not proof that it fails in the actual execution context. Never claim a fix is proved without evidence of the original defect and a separately verified result. Never report a test as passed if not executed. Avoid numeric estimates for unknown production costs. Do not mark a finding resolved because a report was created.

4. EXACT STATIC EVIDENCE REGISTER

All locations below were independently checked in the archive identified above. SHA-256 prefixes identify the inspected file versions; recalculate if a later checkout is reviewed. The observations deliberately omit operational SQL expressions and data.

M01 — Missing Hasura packaging (CONFIRMED_CODE_FACT)
Evidence: no files named up.sql or down.sql; no Hasura metadata YAML detected in the supplied archive.
The two YAML files are loadtest/deploy/before-resources.yml and loadtest/deploy/docker-compose.yml.
General concern: application database SQL is not automatically a Hasura migration project. The CLI configuration version, actual migration runner, database source selection, metadata format and rollback conventions must be established independently.
Do not conclude that the actual repository lacks Hasura migrations. Do not create application-specific migrations or metadata in this review.
Reference: H1, H2, H3.

M02 — psql-specific initialization script (CONFIRMED_GENERAL_INCOMPATIBILITY for raw SQL runners)
File: db/board/20-board-initial-build.sql; digest 6ba766ef224ed613.
Lines 2, 4, 5, 7: psql commands set, gset, if, endif.
Line 8: CALL. Line 11: transaction control inside an anonymous block.
The psql meta-commands are interpreted by psql, not the database SQL parser. They cannot be treated as ordinary server-side SQL.
A script can be valid under psql and invalid if submitted verbatim by a driver or migration API. Do not label the psql script intrinsically broken. The actual runner and failure handling remain separate questions.
Reference: P1, P4, P5.

M03 — Transaction-controlled routine definitions (CONDITIONAL_RISK)
File: db/board/11-board-row-sync.sql; digest c63ec99ed8adf225.
Lines 302 and 318 contain COMMIT.
File: db/board/13-board-maintenance.sql; digest ce9e8272c7e68eb4.
Line 75 contains ROLLBACK.
A routine definition containing a transaction-control statement is not the same as invoking it. Do not remove COMMIT or ROLLBACK merely to make a definition look transactional. PostgreSQL restricts transaction control according to the invocation context, intervening commands and procedure attributes.
Document the general rule and what independent runner evidence is necessary. Do not alter the routines or design their invocation for this application.
Reference: P4, P5.

M04 — Concurrent index creation (CONDITIONAL_RISK)
File: db/board/14-board-source-indexes.sql; digest 1392fdc0208ad71f.
Line 37 contains CREATE INDEX CONCURRENTLY.
The command cannot execute within a transaction block. Distinguish an executed statement from text used to generate a statement. Confirming the token alone does not prove that the existing runner executes it in an illegal context.
The general review should distinguish nonconcurrent DDL, concurrent DDL, generated SQL, and the transaction behavior of the runner. Do not select, tune or implement indexes for the operational application.
Reference: P2.

M05 — Destructive data clearing (CONFIRMED_CODE_FACT; safety impact conditional)
File: db/board/20-board-initial-build.sql; digest 6ba766ef224ed613.
Line 12 contains TRUNCATE.
TRUNCATE removes all rows in its target scope and takes an ACCESS EXCLUSIVE lock. Transactional rollback capability does not mean that a committed truncation is harmless. The affected data, dependencies, authorized maintenance scope and recovery consequences require independent approval.
Flag the operation. Do not design application-specific data-clearing or notification behavior.
Reference: P6.

M06 — Table clustering (CONFIRMED_CODE_FACT; necessity unverified)
File: db/board/20-board-initial-build.sql; digest 6ba766ef224ed613.
Line 14 contains CLUSTER; line 15 contains ANALYZE.
CLUSTER is a physical reorganization operation and can block concurrent access with an ACCESS EXCLUSIVE lock. ANALYZE is a distinct operation that updates planner statistics. Neither command is automatically a defect. Do not infer necessity or quantify duration from its presence.
Reference: P7.

M07 — Dynamic uninstall and concurrent index removal (CONFIRMED_CODE_FACT; rollback safety unverified)
File: db/board/99-board-uninstall.sql; digest 07ff75ba2fb37ac7.
Lines 12, 17, 23, 28, 33 contain gexec.
Line 14 contains DROP INDEX CONCURRENTLY in generated command text.
Line 35 contains a schema-removal statement.
The file uses dynamic command execution rather than a fixed, independently verified rollback inventory. gexec is a psql mechanism. Concurrent index removal has transaction and object-type restrictions. The safety of the selected objects depends on actual ownership and dependencies, not just a schema or name match.
Do not assert that a particular unrelated object will be removed without proving it. Do not generate an operational down migration or execute the script.
Reference: P1, P3.

M08 — Diagnostic runner portability (CONFIRMED_GENERAL_INCOMPATIBILITY for raw SQL runners)
File: db/checks/board-deployment-gate.sql; digest 5c7a640bac81e7de.
Line 2 contains gset.
File: db/checks/catalog-manifest.sql; digest b1619fea85ce8f61.
Lines 2–6 contain set, if, else and endif.
These are client-side constructs. A diagnostic query returning a failed Boolean condition can nevertheless be a successful SQL execution. Conversely, an existing wrapper may already enforce that condition; check evidence rather than assuming it does not.
Separate the report's result from the process exit status. This is a general diagnostic contract review, not authorization to modify the application's deployment gate.
Reference: P1.

M09 — Optional index configuration (CONFIRMED_CODE_FACT; appropriateness unverified)
File: db/board/21-board-source-index-tuning.sql; digest d19ef3b120e06095.
Lines 2–4 and 9–10 contain ALTER INDEX and fastupdate settings.
These are workload-sensitive configuration choices, not evidence of an incorrect schema. Do not infer an optimal value or modify indexes. Distinguish such settings from ordinary declarative object creation in the review.
Reference: P8.

M10 — Elevated routine execution context (CONDITIONAL_RISK)
File: db/board/12-board-source-triggers.sql; digest 9f5e2c543e99c71d.
SECURITY DEFINER occurs at lines 80, 139, 170, 202, 219, 245, 281, 313, 333, 364, 382, 399, 418, 436 and 457. REVOKE occurs at line 549.
The presence of SECURITY DEFINER is not a vulnerability by itself. General security review must recognize effective execution identity, ownership, search_path, schema privileges, default EXECUTE privileges and actual grants as separate concerns. Presence of REVOKE alone does not prove an entire privilege model is secure.
Do not generate or alter domain-specific trigger execution permissions or access policies. State the evidence needed for independent security approval.
Reference: P9.

M11 — Standalone source definitions (MISSING_EVIDENCE for external equivalence)
All files under db/init/ are local source definitions or local environment setup. Their successful installation would prove consistency within that local environment, not equivalence to an external system. No authoritative live schema comparison is established here.
Treat local fixtures, reconstructed schemas and historical observations as separate categories. No source mapping reconstruction, operational relationship verification or domain-specific DDL translation is authorized by this review.

M12 — Materialized view misconceptions (GENERAL FACT CORRECTION)
Ordinary REFRESH MATERIALIZED VIEW is not inherently prohibited inside a transaction block. A normal refresh may block concurrent readers; it does not generally expose intermediate partially refreshed contents. Concurrent refresh has a qualifying unique-index prerequisite; ordinary indexes do not require concurrent refresh.
Do not infer the external writer's actual transaction boundaries or uniqueness guarantees from these facts. Do not redesign the application's catalog architecture or refresh lifecycle.
Reference: P10.

5. COVERAGE MATRIX — ALL SQL FILES

Account for every file, even if there is no confirmed general defect. The digest prefixes and line counts below are archive-derived. A coverage entry does not mean domain-specific correctness is certified.

File | Lines | SHA-256 prefix | Review category
 db/init/00-extensions.sql | 4 | 8c1c2ca1f42ef73c | Local prerequisites
 db/init/01-schemas.sql | 3 | 4c543bcb9584d886 | Local schema setup
 db/init/02-source-tables.sql | 146 | cd96dd22a3a94d11 | Local definitions; external equivalence unverified
 db/init/03-source-indexes.sql | 45 | 8b0ff5e9fe8416eb | Local index definitions; no operational tuning
 db/init/04-sync-counter.sql | 35 | aa896bff3ff2c254 | Local routines/DDL; domain logic out of scope
 db/init/05-source-alignment.sql | 67 | 74a13b328bdd27e1 | Local schema adjustments
 db/init/06-component-membership.sql | 5 | 74fb93d06e1c033e | Local definitions; external equivalence unverified
 db/board/10-board-tables.sql | 94 | 8a91eda70ee5145b | DDL and general safety classification
 db/board/11-board-row-sync.sql | 325 | c63ec99ed8adf225 | M03; domain logic out of scope
 db/board/12-board-source-triggers.sql | 553 | 9f5e2c543e99c71d | M10; domain logic out of scope
 db/board/13-board-maintenance.sql | 123 | ce9e8272c7e68eb4 | M03; domain logic out of scope
 db/board/14-board-source-indexes.sql | 48 | 1392fdc0208ad71f | M04
 db/board/20-board-initial-build.sql | 17 | 6ba766ef224ed613 | M02/M05/M06
 db/board/21-board-source-index-tuning.sql | 12 | d19ef3b120e06095 | M09
 db/board/99-board-uninstall.sql | 37 | 07ff75ba2fb37ac7 | M07
 db/checks/board-deployment-gate.sql | 55 | 5c7a640bac81e7de | M08
 db/checks/board-expected-triggers.sql | 58 | d95af70dcb307533 | Static diagnostic classification only
 db/checks/catalog-manifest.sql | 110 | b1619fea85ce8f61 | M08
 db/seed/herd-fixture.sql | 31 | 61f7a42a6a8b78e0 | Local fixture, not deployment data

If any file differs from the above, first state the new revision and whether the earlier observation still holds. Do not carry forward stale line references. Report absence of a confirmed packaging issue as such, not as full SQL correctness.

6. HASURA REVIEW REQUIREMENTS (GENERAL ONLY)

Identify which properties are missing from the supplied evidence:
- Installed Hasura engine and CLI versions and supported project format.
- Whether the migration runner sends SQL directly or interprets psql commands.
- Transaction boundaries for each supported category of SQL.
- How migration history is represented and how changes are reviewed.
- Distinction between database schema migrations, metadata configuration and seed files.
- Which independent checks establish metadata consistency, not just YAML syntax.
- How access review distinguishes database privileges from Hasura authorization.
- Whether the applicable rollback policy allows irreversible operations and how approval is documented.

Do not invent actual source names, table tracking, role definitions, relationships, event triggers, permission expressions, or metadata include paths for the operational application. A syntactically valid YAML file can still contain inconsistent metadata or incorrect permissions.

General principles to explain:
- Paired up/down files are a common Hasura CLI project representation; the correct format depends on the version.
- SQL and metadata describe different layers. Passing one does not validate the other.
- Transaction compatibility must be established from the actual execution environment.
- A rollback claim must account for pre-existing objects and irreversible data loss.
- A local schema manifest compares only the properties it records.

7. OPTIONAL INDEPENDENT EDUCATIONAL DEMONSTRATION

If an example is needed to clarify a general rule, use a fresh fictional library database containing only books and publishers. No copied application fields or relationships, no operational data, no derived-data synchronization or trigger code.

Explain, at a conceptual level, how one could demonstrate psql versus SQL parsing, transaction legality of concurrent index DDL, a basic reversible schema change and metadata consistency for that unrelated example. No actual database operation is authorized by this prompt. Label hypothetical outcomes as expectations rather than observed tests.

8. REQUIRED REPORT FORMAT

Return one consolidated private report, not multiple overlapping reports.

A. Baseline: archive identity, inspected paths, missing files, applicable documented versions, scope.
B. Confirmed facts: exact observations with file lines and digest prefixes.
C. General incompatibilities: condition, documented rule, why a proposed usage is invalid.
D. Conditional risks: state the missing context and why no definitive defect can yet be claimed.
E. Valid constructs: explain why no blanket correction is justified.
F. Missing evidence: list only independent prerequisites, not speculative domain mappings.
G. Coverage: one row for every SQL file in section 5; separately list the absence of verified Hasura packaging.
H. Open decisions: distinguish general packaging policy from operational implementation outside scope.
I. Proof ledger: source observation, documentation reference, conclusion, uncertainty. Do not claim execution evidence.
J. Scope exclusions: list all operational implementation questions as outside this review.

Rank confirmed portability concerns separately from conditional safety questions. Do not manufacture a high-severity defect merely because a construct is unfamiliar. Do not equate a long file with poor quality. Do not introduce new tools, abstractions, dependencies, or speculative functionality.

Completion means that the general migration-safety findings have been classified, documented and independently reviewable. It does NOT mean that the operational SQL, metadata, deployment, performance or source fidelity has been completed or approved.

9. AUTHORITATIVE TECHNICAL REFERENCES

Use the documented version relevant to the environment. PostgreSQL 14 is the historical investigation baseline, not a new version verification.
P1 — PostgreSQL psql and meta-commands: https://www.postgresql.org/docs/14/app-psql.html
P2 — CREATE INDEX and concurrent transaction restrictions: https://www.postgresql.org/docs/14/sql-createindex.html
P3 — DROP INDEX and concurrent restrictions: https://www.postgresql.org/docs/14/sql-dropindex.html
P4 — CALL: https://www.postgresql.org/docs/14/sql-call.html
P5 — PL/pgSQL transaction management: https://www.postgresql.org/docs/14/plpgsql-transactions.html
P6 — TRUNCATE: https://www.postgresql.org/docs/14/sql-truncate.html
P7 — CLUSTER: https://www.postgresql.org/docs/14/sql-cluster.html
P8 — GIN implementation and fast-update behavior: https://www.postgresql.org/docs/14/gin-implementation.html
P9 — CREATE FUNCTION and safe SECURITY DEFINER usage: https://www.postgresql.org/docs/14/sql-createfunction.html
P10 — REFRESH MATERIALIZED VIEW: https://www.postgresql.org/docs/14/sql-refreshmaterializedview.html
H1 — Hasura migration management: https://hasura.io/docs/2.0/migrations-metadata-seeds/manage-migrations/
H2 — Hasura metadata format: https://hasura.io/docs/2.0/migrations-metadata-seeds/metadata-format/
H3 — Hasura metadata consistency: https://hasura.io/docs/2.0/hasura-cli/commands/hasura_metadata_inconsistency_status/
H4 — Hasura metadata management: https://hasura.io/docs/2.0/migrations-metadata-seeds/manage-metadata/

Do not cite a documentation rule as proof that the installed application has a defect. A documentation rule and a code observation establish a conditional conclusion only when their required execution context is also established.

END OF REVIEW INSTRUCTIONS
