# Handoff: board service review

Tell the new chat to read `HANDOFF.md` in the repo root. Written 2026-12-28.

## Where things are

- Repo: `C:\july\board-service\board-work2`, branch `migration-review-updates`, remote `Julypeleg25/board-work2`.
- Last pushed commit: `f9b3d51`. Two local commits sit on top, **not pushed**: `b536eda` (review areas 3 to 7 and CharacterType) and a merge of `origin/eagles-db-runner` (another author's `packages/eagles-db` service; it also removed the `hasura/` folder and moved `db/board` SQL into that package). The working tree is clean except `HANDOFF.md`. Run `git log -4` and `git status` first.
- Do not commit or push unless the owner asks. The owner's last instruction on CharacterType said: do not push, merge, deploy or touch production data.
- `HANDOFF.md` is untracked on purpose. Leave it out of every commit.
- Packages: `packages/models` (`@herd/models`, zod), `packages/utils` (`@herd/utils`), `packages/service` (NestJS GraphQL over PostgreSQL), `packages/client` and `packages/web` (stand-ins, low priority; the real client lives in another repo).
- Goal (owner's words): code ready to merge into production; simple, readable, best practices, SOLID, DRY; nothing complex without a reason; changes must be justified, "not just for less code".

## What commit `b536eda` holds

1. **Review area 3** (`eagle-selection`, `board/sql`): one selection SQL function with `orConditions`; `board-sql.constants.ts`; `hasSelectedIds`; `preset-selection.queries.ts`.
2. **Review area 4** (`board/query`, `board/query-dependencies`): new folder `packages/service/src/eagle-board-row/` with `EAGLE_BOARD_ROW_COLUMN` (was `FLAT_FIELD`); `eagleBoardRowColumns`; `selectedLabelKeys` required.
3. **CharacterType**: see its own section below.
4. **Review area 5** (`board/shared-queries`): `SharedQuery` registers, updates and unregisters itself with the change notifier; `dispose()` is private; the counter is `receivedChangeCount` / `getReceivedChangeCount()` / `receivedChangeCountBeforeFetch` and counts changes, not lists; `countResultItems` (was `getResultItemCount`).
5. **Review area 6** (`eagles`): `bank-eagle-ids.queries.ts` (was `eagle-search.queries.ts`), test file split in two; `FETCH_EAGLE_VERSIONS_SQL` private.
6. **Review area 7** (`api`, `app`, `main.ts`): `eagleBankInputSchema` picks its six id fields from `eagleSelectionSchema`.

All seven review areas are done. The review found the later areas clean; do not invent more cleanups.

## CharacterType

- `CharacterType` is the original field. `HerdMode` / `herdMode` was a wrong name and is gone. Values, exactly: `OPERATIONAL`, `FLYING_DRILL`, `NOT_FLYING`, `EMPLOYMENT`, `TRAINING`.
- It is required on: `board`, `boardCount`, `boardFilterOptions` (inside the query input), `eaglesByIds` (separate argument), `entityVersionChanges` (stream argument, fixed for the stream's life), `bankEagleIds` (inside the input). `eaglePlanningNames` takes only the eagle id.
- What it does: validated request context, and part of the shared-query key on the three board paths. **No SQL reads it and it selects no database. The owner confirmed the original does the same**, so do not add a SQL condition or routing.
- Never default it and never derive it from reality. Reality does not exist in this service (one `HERD_PG_URL`).
- Owner decisions: `eaglesByIds` keeps two arguments; `entityVersionChanges` keeps its watch/unwatch mutation, although the original differs on both.
- Client: `HerdBoardConfig.characterType` is required; web needs `?characterType=` in the address and shows an error without it; saved boards without a value get the configured one, unknown values are dropped and logged.
- Full record: question 32 in `OPEN_PRODUCTION_QUESTIONS.md`.

## The search: `searchEagleIds` (built on 2026-12-29)

The original has a separate search operation. It is built in `eagle-search.resolver.ts`; the record is question 32. The points below are the history.

- Known: it is a subscription; input `EagleCodeSearchInput { eagleIds: [String], text: String, characterType: CharacterType! }`; `eagleIds` are public eagle ids; it searches `moose.code` with a case-sensitive contains match; it returns matching eagle ids only.
- Owner decisions for this service: it sends live updates when data changes (like the board subscriptions); `%` and `_` are ordinary characters (like the board filter `mooseCodes`, unlike the original).
- **Blocked on two answers the owner is fetching from the original:**
  1. What a missing or empty `eagleIds`, and a missing or empty `text`, mean.
  2. The keyboard conversion applied to the text before matching (its implementation is missing).
- It was built without the keyboard conversion's real implementation: the service calls a stand-in, and the actual repo supplies the real function.
- The file name `eagle-search.queries.ts` was freed for it.

## How the owner wants the work done

1. In a review: read the area in full, bring numbered proposals, wait for a yes before editing.
2. Be a critical senior consultant: real opinion, push back, withdraw your own proposal when it is not justified. The owner asks "what is actually justified?" and expects an honest answer.
3. Explain in short, plain sentences. Lead with what the code does.
4. Questions that depend on production or the original source go into `OPEN_PRODUCTION_QUESTIONS.md`.
5. Tests do not block a simplification: rewrite the tests.
6. Do not run integration tests, the kit database test or the load test unless asked (the owner said "not now").

## Code rules

- **Naming (owner's rules, restated 2026-12-28): a name must always be clear and meaningful, simple, and not general.** No jargon a reader needs explained (the owner rejected "batch", "processed"). Booleans `isX`, accessors `getIsX()`; avoid `verify`, `check`, `waitFor`. If a name is rejected once, give one firm recommendation with reasons instead of a list of variants.
- No inline types: every object shape and literal union is a named type in a neighbouring `.types.ts` file. One approved exception: `fetchRows<{ id: string }>`.
- No guards, error codes or fallbacks for cases that cannot happen.
- No comments in TypeScript sources, except the ones the owner asked for (the `orConditions` TODO in `eagle-selection.sql.ts`).
- Logging, metrics and auth are replaced by private services in production: do not clean up or re-plumb them.
- Source tables are replicated; only the replicator writes them. Real repo (INT) names win: report mismatches, never rename.
- Client package is low priority.
- Prettier: single quotes, trailing commas, width 110.

## Commands (run from the repo root)

- Type check: `npm run typecheck` (also runs `tools/sql/verify-board-query-metadata.mjs`).
- Unit tests: `npx vitest run` (59 files, 467 tests pass after the merge; one test failed once in the first run after the merge and passed in the next three runs, name not captured, so treat one of the new `packages/eagles-db` tests as possibly flaky).
- Full build including the web app: `npm run build` (passed after CharacterType; not re-run after areas 5 to 7).
- Integration tests (only when asked): `npm run db:test:up`, `npm run build:service`, `npx vitest run --config vitest.integration.config.ts packages/service`, `npm run db:test:down`.
- The disposable test database is on port 55433. Never point anything at ports 25434 or 25435: that is the owner's local cluster.

## Traps

- Before removing or un-exporting anything, search `tools/`, `scripts/` and `loadtest/` too. The metadata tool reads `EAGLE_BOARD_ROW_COLUMN`, `GROUP_FIELDS`, `SORT_FIELDS` and `EAGLE_ENTITY_DATA_SQL` from `dist`.
- Many files are CRLF. Scripted edits must keep line endings (small Node scripts were used). Python is not installed.
- `OPEN_PRODUCTION_QUESTIONS.md` is sometimes locked by another program; a failed write can simply be retried.
- Another chat may have a dev server running in this folder. Stop only programs you started.
- `schema.graphql` reaches `dist` only through `scripts/copy-assets.mjs`; use `npm run build:service`.

## Not verified

- Integration tests, the kit database test and the load test have not been run since `f9b3d51`. Two integration specs were edited without running: `graphql-websocket.integration.spec.ts` (documents now send `characterType`) and `standalone-schema.integration.spec.ts` (import paths).
- Web unit tests (`ng test`) do not compile, on fields unrelated to this work (`eagleAbsenceFeature`, `mapVisibilityFeature`, `limit`, `token`). They were stale before.

## Known leftovers

- `tools/sql/explain-matrix.mjs` is broken from before.
- `packages/client/test/client-service.integration.spec.ts` is stale (`new HerdApi(socket)` without a character type).
- The load test still sends `herdMode: 'ACTIVE'` to the lab baseline API in `loadtest/k6/lib/systems.js`; that API's schema is not in this repo, so the line was left.
- `timer-to-replicator.md` still describes the old two-argument timer file.
- The `orConditions` name in `eagle-selection.sql.ts` has a TODO to rename it later.

## Still open with the owner

1. The two `searchEagleIds` answers above.
2. Whether to push the two local commits (not asked yet; the owner said do not push).
3. Answered 2026-12-29: `/readiness` follows change polling. It answers 503 while polling is not working, also after it worked before.
4. Whether the "no inline types" rule should be relaxed in general. Not answered.
5. Older open items in `OPEN_PRODUCTION_QUESTIONS.md`: questions 30, 35, 36, 40. Asked since: 41 to 46.

## Decided, do not raise again

- No SQL condition and no routing by `characterType`.
- `herdEnvironment` is removed and stays removed.
- The sync queue check is not in the service. Since 2026-12-29 it belongs to `eagles-db` (`packages/eagles-db/src/verify/verify.ts`), see question 27.
- A config module of its own, a shared retry helper for `SharedQuery` and `EntityVersionFetcher`, a table pattern for the filter blocks, and a `SOURCE_TABLE` constant were all considered and dropped as not justified.
- The sha256 query key, the four maps by query kind, and `EntityVersionFetchDependencies` stay.
- A second `entityVersionChanges` stream on one socket is not expected from the client (question 33). If one arrives, the service closes the first stream; before 2026-12-29 it crashed the process.
- The scratch documents and zip files at the repo root, `migrations-opencode/`, and unreferenced scripts under `tools/`, `scripts/`, `loadtest/` are the owner's working material: do not touch beyond what a change requires.
