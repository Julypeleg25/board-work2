



HERD BOARD — APPROVED CORRECTIONS AND CONTINUATION INVESTIGATION
Batch 4 completion + Batch 5 production-readiness review

1. PURPOSE AND BASELINE

Continue the standalone synthetic Herd repository. The latest reviewed archive is board-work2-hornet-catalog-view-and-build-fixes.zip. Do not restart the project or redo resolved reviews. Inspect the actual current checkout before changing anything; the checkout may be newer than the archive. Record the starting revision if Git is available. Preserve unrelated changes.

There are two distinct kinds of work in this instruction:
A. IMPLEMENT the approved, independently verifiable local corrections in Batch 4.
B. INVESTIGATE the remaining unresolved design and fidelity questions, including Batch 5 service/contract and Batch 6 client integration readiness. Implement straightforward local corrections only when their desired behavior is established and the scope explicitly permits it. Present genuine design decisions before implementing a new architecture.

The user wants the standalone implementation to be as complete, understandable and internally consistent as possible. Where a dependency cannot be supplied by the synthetic repository, describe the integration responsibility in a concise generic comment at the appropriate boundary. Do not invent proprietary interfaces, external behavior, or schema definitions.

2. AUTHORIZATION AND CONFIDENTIALITY

- Work only on the authorized synthetic Herd checkout, using Herd names exclusively.
- No actual database/repository access, original identifiers, source mappings, screenshots, confidential data, tokens, URLs, infrastructure details, or original source excerpts.
- Use only independently approved anonymized reference evidence supplied to this task. The local catalog is evidence of local structure, not proof of external equivalence. External application-specific semantics and integrations must be verified separately by the authorized maintainers.
- No tests: do not create, modify, remove or execute tests in this round. Record affected tests and future validation requirements. Do not weaken tests to make changes appear successful.
- No benchmarks, Docker database startup, migrations against a running database, database experiments, live commands, destructive database actions, deployment or global configuration changes.
- Static source inspection, local implementation changes, diff inspection, and non-executing consistency checks are authorized. A normal build/typecheck is optional if available and it does not run tests or require accessing a database; report explicitly whether run. Do not install new tooling just to validate this round.
- No automatic commits, pushes, remote changes or history rewrites. Do not overwrite unrelated work.
- If a task depends on missing evidence or cannot be completed within scope, report the precise blocker and continue other independently resolvable work. Do not repeatedly attempt declined work by disguising its purpose.
- No new tracked investigation documents, prompts, screenshots or evidence files. Return concise anonymized reports in the response or an explicitly private location outside the checkout. Preserve private copies of working evidence outside Git before removing it from the implementation tree.

3. USER DECISION REGISTER — CONTROLLING INSTRUCTIONS

D01 Materialized-view model and current local refresh lifecycle: ACCEPTED for this round. Do not replace the catalog architecture, introduce recurring refresh infrastructure, add catalog triggers or reopen the general materialized-view alternatives without a concrete new local defect. Acceptance is not proof of external parity.
D02 Current catalog grouping, label ordering and duplicate-label behavior: ACCEPTED. Preserve it. Do not restore older behavior merely because it differs from the previous checkout.
D03 Full-data synchronization deployment verification: DEFERRED. Keep the existing count_stale_rows procedure and deployment-gate behavior unchanged for now. Document the potential cost; do not make it faster, remove it, execute it, or substitute a different gate without approval.
D04 Initial-build queue processing: CORRECTION APPROVED. Review the completion condition and correct demonstrably unsafe completion behavior using the existing local mechanisms.
D05 Initial-build change-log truncation: CORRECTION APPROVED. Eliminate unsafe deletion of notification history; distinguish disposable fixture reset from operational initialization.
D06 Rebuild notifications: CORRECTION APPROVED IN PRINCIPLE. Preserve the normal notification and consistency guarantees; implement only a minimal solution whose prerequisites are established. If safe suppression needs a new contract, present that decision instead of assuming permission to suppress notifications in all rebuilds.
D07 Concurrent relationship changes: INVESTIGATE. Review generic consistency guarantees and existing mechanisms. No new reconciliation architecture is approved in this round. Owner-specific relationship semantics require independent confirmation.
D08 Rebuild performance: SEPARATE INVESTIGATION. No benchmark, runtime tuning or speculative performance refactor in this round.
D09 Structural fidelity: HIGH PRIORITY. Fix independently established local discrepancies; distinguish them from unverified external definitions. Do not claim full fidelity or reconstruct missing external rules.
D10 Investigation documents: REMOVE FROM TRACKED IMPLEMENTATION. Preserve private copies outside the repository. Check for historical exposure but do not rewrite history.

Additional decisions still open: upgrade migration for existing local catalog installations, the need for CLUSTER during initialization, any changes to the deferred deployment gate, and unverified external integration contracts. Fix the known standalone Docker network-name mismatch if still present. Do not infer approval of unrelated refactoring.

4. READ THE CURRENT CODE FIRST

Review at least:
  db/init/ (all seven initialization SQL files)
  db/board/10-board-tables.sql
  db/board/11-board-row-sync.sql
  db/board/12-board-source-triggers.sql
  db/board/13-board-maintenance.sql
  db/board/14-board-source-indexes.sql
  db/board/20-board-initial-build.sql
  db/board/21-board-source-index-tuning.sql
  db/board/99-board-uninstall.sql
  db/install-sequence.json
  db/checks/board-deployment-gate.sql
  db/checks/board-expected-triggers.sql
  db/checks/catalog-manifest.sql
  db/checks/local-expected.json
  db/seed/herd-fixture.sql
  scripts/database.mjs and scripts/test-cluster.mjs
  loadtest/deploy/docker-compose.yml
  package.json and the relevant workspace package manifests

Compare the current implementation with the observations below. Do not report a defect as present if it was already fixed. Use file paths and line references from the current checkout in the final report. All names and examples must be synthetic Herd names.

5. BATCH 4A — APPROVED LOCAL CORRECTIONS

5.1 Initial-build completion and history lifecycle

Evidence from the latest reviewed archive: 20-board-initial-build.sql checks for connected Herd service application names, calls board.rebuild(), repeatedly calls board.sync_queued_eagles() in a DO block, exits when the returned successful count is zero, truncates board.change_log, clusters board.eagle_row, analyzes it, and prints health and missing/leftover counts.

The previous unconditional queue truncation was removed. Retain that improvement. Do not restore it. The queue is durable pending work, not temporary rebuild output.

A zero successful count is not evidence that there is no pending work. It can mean work remains but no requests succeeded, or other work is temporarily unavailable. The archive's sync function returns a count of successfully handled queue rows, not a proof of empty queue. The script must not describe a failed or incomplete initialization as successful.

Implement the smallest local correction that makes incomplete initialization explicit, preserves pending work and avoids an endless loop on persistent failures. Use existing return values, queue-state observations and the existing failure mechanism where sufficient. Distinguish work remaining from successful progress, and fail clearly rather than claiming completion when the required condition is not met. Review the existing gate/runner integration without changing deferred full-data verification. Do not introduce a retry scheduler, new persistent state, automatic startup rebuild or new arbitrary tuning limits. If writes are allowed concurrently, a momentarily empty queue is not a proof of a globally stable dataset; document the deployment preconditions and ownership of readiness. Do not claim the service-connection-name check guarantees quiescence or authentication.

Remove unconditional truncation of operational change history from the general initialization path unless a separately verified disposable-reset contract explicitly requires it. Preserve the distinction between a local disposable fixture reset and real initialization. Do not silently reset identity sequences or cleanup progress, delete pending queue entries, or bypass the existing missed-history recovery model. Trace all callers and keep the normal lifecycle coherent. Do not execute these scripts.

5.2 Notification behavior — establish scope before modifying

The reviewed synchronization function in 11-board-row-sync.sql inserts or updates the local derived row, retains the no-op guard WHERE board_row IS DISTINCT FROM EXCLUDED, and records changed/deleted rows in the history in the same transaction. The rebuild uses that same function and commits by chunk. The final rebuild entry uses a wildcard entity-version notification and a placeholder identifier rather than a real entity ID.

Preserve the existing unchanged-row protection and transaction atomicity. Do not change normal operation, live rebuild or history consumers merely to reduce history volume. Distinguish initial population, offline rerun, and a rebuild with active consumers. The absence of a service connection at a single instant is not a durable guarantee that no consumer can connect during initialization.

Determine whether the repository already has an explicit, enforced disposable/offline initialization boundary sufficient to avoid unnecessary initial history without affecting normal producers. If there is a proven safe minimal correction within that boundary, implement it and describe the guarantee. Otherwise retain existing notification generation and report the concrete missing prerequisite or decision. Do not add a process-wide flag that accidentally suppresses unrelated source changes; do not remove the live rebuild completion event or replace detailed invalidation with an incomplete global event. Keep external application-specific invalidation semantics for owner verification. Do not run database operations.

5.3 Standalone configuration

The reviewed loadtest/deploy/docker-compose.yml documents the local cluster network herd-standalone-cluster-net but defaults the external network to herd-cluster-net. Compare the current cluster script and Compose file; correct the inconsistent local default if still present. Preserve explicit environment overrides and existing resource settings. Check associated local documentation/comments and paths for consistency. Do not run Compose, k6, tests or campaigns. Record remaining external synthetic resource dependencies for later rather than adding a new simulator in this batch.

5.4 Remove private working inputs from the implementation tree

The reviewed archive contains these root files:
  Codex_Batch_4_Remaining_Database_Investigation.txt
  Herd_Board_Structural_Fidelity_Evidence_and_Intentional_Differences.txt
  Herd_Materialized_View_Investigation_Plan.txt
  calude_prompt.md

Verify current paths. Preserve private copies outside the checkout where authorized, then remove these files from the tracked implementation and working tree as appropriate. Do not include the private copies in any patch or report. Inspect other tracked documentation/assets only for unauthorized evidence or obsolete investigation material; do not remove necessary license notices, tooling configuration or application files. Add precise ignore rules for private working inputs if appropriate, not a broad rule hiding all documentation or SQL. Report whether any confidential material appears in available history without quoting it. No history rewrite or push. A clean working tree does not erase remote exposure.

6. BATCH 4B — HIGH-PRIORITY STRUCTURAL FIDELITY

Use Herd_Board_Structural_Fidelity_Evidence_and_Intentional_Differences.txt only as a private input if provided; it contains a recorded local catalog and separately classified evidence. The baseline is not an independently approved external structural specification. Retain the accepted catalog model and grouping behavior (D01/D02). Reconcile stale local expected-catalog entries with approved local structural changes, not by blindly regenerating expected values to make checks pass.

Review the local definitions and local consumers systematically for contradictions in relation types, schema ownership, column names/types/nullability/defaults, constraints, identifier representation, arrays/JSON, geometry types, indexes, views, functions, triggers and migration order. Investigate cross-file mismatches between SQL, local fixtures, runtime queries, GraphQL types, shared models and local verification metadata. Implement verified local structural corrections, with a narrow diff and a clear reason. Do not invent external relationship directions, cardinalities, joins, field mappings, or business rules. If the expected external definition is not independently established, identify the exact category and owner confirmation needed using neutral terms. Do not request or include original screenshots or private mappings.

For every reviewed discrepancy, report:
  local identifier and file/line | previous/current definition | intended local invariant or approved evidence | classification | action taken | remaining verification

Use classifications: CONFIRMED_LOCAL_DEFECT, CORRECTED_LOCAL_DEFECT, VERIFIED_OBSERVATION, ACCEPTED_INTENTIONAL_DIFFERENCE, LOCAL_CONSISTENT, EVIDENCE_MISSING, DECISION_REQUIRED, DEFERRED.
Do not infer external correctness from a passing local catalog comparison. Do not call all existing columns incorrect merely because no independent source reference is available.

7. BATCH 4C — REMAINING STATIC INVESTIGATIONS

7.1 Migration compatibility: examine whether the current installation process claims support for upgrades of an existing local catalog installation or only fresh/disposable installation. Describe the observed differences, ownership/dependencies, and migration risks. Present the required decision about upgrade support. Do not create a speculative conversion migration. If a verified local command explicitly promises an already supported lifecycle but references a missing object, correct that narrow local mismatch if authorized.

7.2 Initialization operations: explain the purpose and cost of CLUSTER and ANALYZE in the current script. Determine whether the operational preconditions justify them. Report the recommendation; do not remove either merely for aesthetics. Explain the roles of source initialization, board installation, initial population, queue processing, verification, service activation and uninstall. Keep the existing centrally defined install sequence; do not run it.

7.3 Deployment checks: the reviewed gate calls board.count_stale_rows(0), which executes the synchronization function over chunks and rolls back each chunk, then reports the stale-row count. This is not a lightweight read-only check. D03 defers all changes to this behavior. Verify the existing failure handling statically and record the cost and limitations. Do not execute this procedure or modify its behavior in this round.

7.4 Generic concurrency and history invariants: distinguish known-row synchronization, completeness of work discovery, transaction visibility, rollbacks, cleanup and deferred work. Review existing transaction boundaries, lock ownership, queue completion and error propagation at a generic local database level. Preserve atomic writes and existing consistency safeguards. Do not design or implement new domain-specific relationship discovery, source rules or operational optimizations without independent owner verification. State the remaining decision and missing evidence.

7.5 Rebuild performance: preserve the previous finding that slow execution is unresolved. Do not tune settings, add indexes, change lock semantics, adjust batch sizes, instrument or run a rebuild. Explain at a general PostgreSQL level what evidence would distinguish plan/computation cost, storage, temporary spills, locking and writes. A static observation is not a benchmark or measured improvement. No need to reproduce confidential environment measurements in the new repository.

8. BATCH 5 — PRODUCTION-READINESS INVESTIGATION AND LOCAL CORRECTIONS

Start after the authorized Batch 4 changes are complete or independently blocked. This batch must be a real static review of the existing code rather than another broad architectural proposal. Use the synthetic repository's own contracts and approved anonymized requirements. The goal is a maintainable, secure standalone service with clearly defined integration boundaries, not implementation of unknown external application behavior.

8.1 Review method
- Inspect the actual file tree, entry points, dependency injection and callers. Trace the lifecycle from application bootstrap through request handling, cancellation and shutdown.
- For each issue explain what the existing code does, why it exists, what is demonstrably wrong or unnecessary, and the smallest safe correction. Include file/line evidence.
- Implement only unambiguous locally established defects (e.g., inconsistent local imports/types/configuration, demonstrably incorrect generic lifecycle handling, missing generic security boundary documentation). If a change would alter externally observable semantics, require a new external interface, affect database concurrency or redesign shared state, present a decision rather than silently changing it.
- Do not introduce a new framework, contract workspace, artificial adapter layer, external API simulation or extensive mocking infrastructure.

8.2 Authentication and authorization
Inspect the local HTTP and WebSocket context, authentication configuration, service bootstrap, resolvers, client transport and error paths. In the reviewed archive GraphQLContext holds an optional socket and cancellation signal; the HTTP context creates an abort controller. Those observations do not establish an authentication contract.

Establish the local trust boundary: authenticated principal, verified credentials, authorization, missing/invalid credentials, connection initialization, request context, expiration/reconnection policy and safe errors. Do not treat an unverified decoded token or a caller-provided role as authenticated. Do not expose tokens in logs or source files. If existing local requirements explicitly specify a safe synthetic authentication mechanism, review it against those requirements. If the external provider, claim mapping, policy or handshake contract is absent, do not guess or construct a production-compatible implementation from assumptions. Identify the appropriate boundary and add a concise generic integration comment where necessary. Never weaken authentication for local convenience.

8.3 Application context (character and reality)
The existing local SDL contains HerdEnvironment and HerdMode. Review the actual local types and callers and identify whether concept separation, propagation or validation is inconsistent with established local requirements. Do not assume these enums exactly represent an external context contract. Do not invent context values or endpoint-routing policies. Establish ownership of trusted context and the distinction between identity/authorization, request context and deployment configuration. Mark unresolved external semantics for the owner; document necessary integration responsibilities generically. Correct only verified local inconsistencies.

8.4 Schemas, contracts, models and functions
Review packages/contract, GraphQL SDL and resolver declarations, input validation, shared types and reusable local client operations. Check internal agreement between names, scalars, nullability, optional values, required fields, input/output shapes, operation kinds, transport and error handling. Keep local behavior coherent. Preserve the approved workspace structure for now; do not split or reorganize contracts unless the user approves that change separately. Do not infer missing external operations or application-specific field semantics. Where an actual application model or helper is required, leave a concise generic integration comment instead of a fake implementation. Review ordinary generic validation and type safety without adding arbitrary input limits or unrelated schemas.

8.5 Configuration, dependencies and service lifecycle
Inspect package manifests, application modules, config schemas, database connection utilities, entry points and teardown. Verify local configuration names/defaults and meaningful validation against actual consumers. Distinguish build-time, runtime and local-only configuration. Use explicit secret injection rather than hardcoded production credentials. Keep external integrations at natural existing boundaries. Review cancellation propagation, resource cleanup and ordinary error handling. Identify unused configuration, gratuitous wrappers, duplicate helpers or inconsistent names, but avoid churn to working code. Preserve existing read/write separation and consistency mechanisms; do not optimize capacity or change pool sizing/replica policy in this round.

8.6 Query and entity-data infrastructure — static review scope
Inventory the relevant service files and generic resource ownership, query lifecycle, invalidation contract, entity version and subscription boundaries. Explain existing behavior and document any demonstrable local inconsistencies or unresolved lifecycle decisions. Do not redesign scheduling, caching, batching, relationship selection or version semantics. Keep the deferred resultStreamId/resultVersion question open until an end-to-end review establishes whether either is actually needed; first establish whether these fields still exist in current code. No arbitrary new limits, batch sizes, retry layers, metrics or logging. Preserve approved prior removals. Do not claim scalability or performance from static review.

9. BATCH 6 — REUSABLE CLIENT READINESS (STATIC REVIEW AND APPROVED LOCAL FIXES)

Review packages/client and packages/web in coordination with the service contracts. Identify which functions are reusable library behavior and which depend on the synthetic demo. Review generic transport ownership, token/context provision boundaries, cancellation, Angular Signals lifecycle, subscriptions, cleanup, cache consistency and error handling. Check that the local operations match the local SDL. Preserve working client functionality and existing state organization; no broad redesign or unnecessary wrappers. Do not invent external UI, domain behavior, service calls or unavailable application APIs. Report unresolved external model and context requirements for authorized owner verification.

The objective is clear integration boundaries. Where a reusable function cannot complete an external dependency locally, document at the actual boundary what the host must supply, what responsibility the local function retains, and which behavior requires confirmation. Do not add integration comments to code that already works and does not require external adaptation. Keep comments concise and non-confidential, for example:
  // Production integration: obtain credentials from the host application's authenticated credential provider.
  // Production integration: the host supplies the validated application context; do not infer it from client input.
  // Production integration: confirm this local model against the host's supported contract before replacing it.
These are examples, not instructions to insert them verbatim everywhere. Do not leave a security-sensitive production entry point silently accepting requests because a comment exists. Any unavailable mandatory dependency must be explicit and fail safely at the appropriate boundary.

10. ENGINEERING STANDARD FOR EVERY CHANGE

Correctness first; simplicity and maintainability; preserve proven behavior and avoid performance regressions. Keep responsibilities clear, names consistent, and dependencies explicit. Prefer the existing local naming vocabulary and straightforward functions. Do not remove important guards to shorten code or add speculative mechanisms for completeness. Do not rename or move code solely for aesthetics. Separate existing defects from new changes. Do not assume an optimization is faster without later measurement. Use normal errors where sufficient; retain required transport/security semantics. Remove redundant comments, but retain concise explanations of non-obvious invariants and genuinely unavailable integrations.

For changes that are safe and authorized, make the change rather than returning only suggestions. For genuine decisions, supply alternatives, trade-offs and a recommendation; do not implement the decision without approval. Do not let an unresolved external requirement block an unrelated local fix.

11. REQUIRED FINAL OUTPUT (ONE CONSOLIDATED REPORT, NOT TRACKED DOCS)

A. Starting revision and files actually inspected. Note missing private inputs.
B. Decision register D01–D10: accepted/deferred/implemented/blocked status, what changed or was deliberately preserved.
C. Implemented corrections: exact local file paths and line references, old/new behavior, reason, authorization basis, effect on consistency and affected callers. Summarize private-file removal without exposing contents.
D. Structural comparison register using the classifications in section 6. Explicitly separate verified local corrections from externally unverified definitions.
E. Remaining database decisions, with options, recommendation, trade-offs and prerequisites. Include migration support, CLUSTER, deferred deployment gate, and notification suppression only if unresolved.
F. Service/client readiness register: local implementation complete / local correction implemented / generic integration comment added / decision required / missing external evidence. Give the integration boundary and required owner input without original names or private details.
G. Ordered next implementation plan for unresolved and approved work, preserving existing architecture. State whether Batch 4 can be considered implementation-complete or not and why. State the exact Batch 5/6 checkpoint.
H. Validation record: static checks performed, any build/typecheck performed, failures and affected future tests. Tests, benchmarks and database execution are explicitly deferred. Do not claim runtime verification. No generated test changes.
I. List every remaining blocker and every item not investigated. Do not label work complete solely because a report was produced.

12. COMPLETION CONDITIONS

Finish all independently resolvable authorized corrections, then provide the report. Preserve the accepted materialized view and grouping. Leave the full-data gate deferred. Do not discard pending work or notification history as an expedient. Use a single coherent local implementation and preserve the user's no-tests instruction. Keep external structural and application-specific verification explicitly separate from local correctness. No actual-repository migrations or deployment. No private source artifacts in the implementation repository. No automatic push.




