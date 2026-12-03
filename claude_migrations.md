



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




