# The performance suite

It answers one kind of question: **how long does it take, and did my change make it slower?** Read
`docs/11-where-the-time-goes.md` first. Each scenario here measures named stages of that map.

**A number from one environment says nothing about another.** A run on a developer's machine is for comparing
a change with its baseline on the same machine. What production does must be measured in an environment built
like production.

## 1. What is here

| Path | What it is |
|---|---|
| `data/generate-source-data.sql` | Fills empty source tables with any number of eagles. The same input always gives the same data. |
| `writer/source-writer.mjs` | A small HTTP server that changes source rows on request, so a scenario can time a change. **It writes to the source tables.** |
| `k6/scenarios/` | One file for each question. |
| `k6/lib/` | What the scenarios share: the socket, the operations, the board catalog, the settings. |
| `run.mjs` | Runs one scenario, records the result, and compares it with the baseline. |
| `baselines/<environment>/` | The result each scenario is compared with. Kept in the repository. |
| `results/` | Every run's result. Not kept in the repository. |

## 2. The scenarios

| Scenario | The question | Its own measurements | Map stages |
|---|---|---|---|
| `open-board` | How long does a board take to open? | `board_first_result_ms`, `board_first_result_bytes` | A1 to A3, B6, B7, B9 |
| `change-latency` | How long does a change take from the source table to a client? | `source_write_ms`, `change_to_client_ms` | B1, then B2 to B9 |
| `hold-boards` | What does it cost to keep many boards open, and the counts of closed boards, while data changes? With a long duration it is the soak. | `board_updates`, `board_update_bytes`, `count_first_result_ms`, `count_updates`, memory before and after | B5 to B9 |
| `large-statement` | What happens to an open board when one statement changes many eagles? | `bulk_statement_ms`, `bulk_first_update_ms`, `bulk_settled_ms`, `bulk_updates` | B1, the queue |
| `reconnect-storm` | What happens when every client reconnects at once? | `reconnect_first_result_ms` | A1 to A3, B6, B7 |
| `change-query` | What does a user cost who keeps changing the grouping, sort and filters, with the filter panel open? One change in three is replaced before its result is used. | `board_first_result_ms`, `filter_options_first_result_ms`, `query_changes`, `query_changes_abandoned` | A1 to A3, B6, B7, B9 |
| `scroll-eagles` | What does it cost to show the rows of a board (watch each eagle's version, fetch it, search), and how fast does a changed eagle reach the screen? | `eagle_watch_ms`, `eagle_fetch_ms`, `search_first_result_ms`, `version_change_to_client_ms`, `eagle_refetch_ms` | B1, then B2 to B9, for one eagle |

Every scenario fails when an operation returned an error, when a first result did not arrive in time, or when
a socket failed. A run with such a failure is not a measurement.

**The boards have filters.** The catalog (`k6/lib/boards.js`) gives the boards its filters in turn, one for
each kind of condition the board SQL has: a list of values with a missing value, a both-values list, a text
search, a range of times, an area, the time-critical gate, a condition on the moose, and conditions on tables
beside the flat row. `BOARD_FILTERS=none` removes them, to measure the unfiltered board alone.

**Every operation of the API is used by a scenario,** except the two plain lookups `bankEagleIds`
and `eaglePlanningNames`.

**Not covered:** the client's own work after a result arrives (stage B10), the delay of a replica (B3) unless
the environment has one, and an outage of change polling itself; `reconnect-storm` measures only what follows
one.

## 3. What a run needs

1. **A database that may be written to,** with the source tables, the generated data and the board schema.
   The writer refuses a database whose comment is not the marker (section 7).
2. **The API service** reading that database, or its replica.
3. **The database service,** for `large-statement`: it drains the queue.
4. **The writer,** for every scenario except `open-board`, `reconnect-storm` and `change-query`.
5. **k6,** as a program on the machine or as its Docker image.

## 4. Settings

All are environment variables. The scenarios read the first group; `run.mjs` reads the second.

| Variable | Default | Meaning |
|---|---|---|
| `SERVICE_WS_URL` | `ws://host.docker.internal:8090/graphql` | Where k6 reaches the API service. |
| `WRITER_URL` | `http://host.docker.internal:9500` | Where k6 reaches the writer. |
| `EAGLES` | 200000 | The number the data was generated with. The board catalog is computed from it; a wrong value gives empty boards. |
| `USERS`, `DURATION_S`, `RAMP_S` | 10, 60, 10 | Clients, how long they stay, and over how long they arrive. |
| `BOARD_SIZE` | `mixed` | `small` (about 50 eagles), `medium` (`EAGLES` / 200), `large` (`EAGLES` / 20, up to the result limit) or `mixed`. |
| `DISTINCT_BOARDS` | 50 | How many different boards the clients choose from. 1 puts every client on one shared query. |
| `BOARD_FILTERS` | `mixed` | `mixed`: the boards take the catalog's filters in turn. `none`: no board has a filter. |
| `BOARDS_PER_USER` | 1 | Boards each client holds open. |
| `COUNTS_PER_USER` | 2 | `hold-boards`: closed boards each client holds the count of. |
| `THINK_MS`, `ABANDON_AFTER_MS` | 2000, 10 | `change-query`: the time between two changes, and the time after which every third change is replaced. A query that answers sooner is not abandoned; `query_changes_abandoned` says how many were. |
| `VIEWPORT_ROWS`, `SCROLL_EVERY_S` | 30, 2 | `scroll-eagles`: the rows on the screen, and how often the client moves on to the next rows. |
| `CHURN_PER_S` | 0 | Single-eagle changes a second that the writer makes in the background. |
| `PROBES`, `PROBE_EVERY_S` | 5, 2 | `change-latency`: the clients that time changes, at most 24, and how often each changes an eagle. In `scroll-eagles` every client changes its first eagle every `PROBE_EVERY_S` seconds (default 5; 0 turns it off, and the writer is then not needed). |
| `BULK_EAGLES`, `QUIET_S` | 5000, 15 | `large-statement`: eagles in the one statement, and how long without a result counts as settled. |

| Variable | Default | Meaning |
|---|---|---|
| `K6` | `docker` | `docker`, or the path of a k6 program. |
| `SERVICE_METRICS_URLS` | `http://127.0.0.1:8090/metrics` | The `/metrics` address of each API pod, separated by commas, as seen from where `run.mjs` runs. |
| `WRITER_URL_FROM_HERE` | `http://127.0.0.1:9500` | The writer, as seen from where `run.mjs` runs. |
| `PERFORMANCE_ENVIRONMENT` | `local` | The name of the folder under `baselines/`. |
| `PERFORMANCE_TOLERANCE` | 0.25 | How much worse than the baseline a 95th percentile may be before the run fails. |

## 5. Running

```
node performance/run.mjs change-latency
node performance/run.mjs change-latency --save-baseline
```

The result file holds the settings, the revision, what data the database held, k6's measurements (median, 95th
percentile and maximum of each time), and **what the service measured itself in the same period**: the mean of
each duration metric and the increase of each counter, added over all pods. Read both sides together: a slow
`board_first_result_ms` with a fast `eagles_bff_query_fetch_duration` means the time went somewhere else than
the database.

**Before and after a change:** save a baseline on the old revision, make the change, run again. The run prints
each time beside its baseline and fails when one got worse by more than the tolerance. Run each side more than
once: one run is not a measurement, and two runs of unchanged code differ.

## 6. Adding to the suite

- **A filter, grouping or sort:** add it to `FILTERS`, `GROUPINGS` or `SORTS` in `k6/lib/boards.js`. Every
  scenario that takes boards from the catalog then uses it. Check that the filter keeps eagles of the generated
  data.
- **An operation:** add its text to `k6/lib/documents.js`, equal to what the client sends
  (`packages/client/src/transport/herd-api.ts`). For a subscription add its measurements and one function to
  `k6/lib/client.js`, like `subscribeToBoardCount`: the shared `subscribe` records the first result, counts the
  updates and the errors. Send a query or a mutation with `socket.request`, as `scroll-eagles` does.
- **A scenario:** one file in `k6/scenarios/`. `run.mjs` finds it by its name. Start it with the question it
  answers and its measurements, spread `CORRECTNESS_THRESHOLDS` into its thresholds, and add it to the table
  of section 2. Name a time `..._ms`: only those are compared with the baseline.
- **A setting:** read it in the scenario, and add its name to `scenarioSettingNames` in `run.mjs`, or the
  runner does not pass it on.
- **A change to the data:** `data/generate-source-data.sql`. Every saved baseline is then void.

## 7. Preparing a database on a developer's machine

**Never use the ports or the container names of a database you care about.** `npm run cluster:up` removes
containers named `herd-standalone-cluster-primary` and `herd-standalone-cluster-standby` before it creates
new ones.

```
# A database of its own, on a port of its own.
HERD_TEST_DB_CONTAINER=herd-performance-db HERD_TEST_DB_PORT=55440 node scripts/database.mjs up
HERD_TEST_DB_CONTAINER=herd-performance-db HERD_TEST_DB_PORT=55440 node scripts/database.mjs install --source-only

# The data, BEFORE the board schema, so the initial build computes the flat rows.
docker exec -i herd-performance-db psql -U postgres -X -q -v eagles=20000 -f - < performance/data/generate-source-data.sql

HERD_TEST_DB_CONTAINER=herd-performance-db HERD_TEST_DB_PORT=55440 node scripts/database.mjs install --board-only
```

The generator ends with `VACUUM ANALYZE`. Data loaded any other way needs one before the board is installed:
without it the initial build takes many times longer (section 8).

Then the service, built from the committed code, and the writer:

```
git archive HEAD | docker build -f performance/Dockerfile -t herd-board-service:performance -
docker run -d --name herd-performance-api -p 127.0.0.1:8090:3000 \
  -e HERD_PG_URL=postgres://postgres@host.docker.internal:55440/postgres herd-board-service:performance

PERFORMANCE_PRIMARY_URL=postgres://postgres@127.0.0.1:55440/postgres node performance/writer/source-writer.mjs
```

`scripts/database.mjs up` marks the database with the comment `herd-disposable-test`. The writer checks for
it. In another environment, mark the database that may be written to with `COMMENT ON DATABASE` and give the
same text in `PERFORMANCE_DATABASE_MARKER`. **Never mark a database that holds real data.**

## 8. What the first runs found

Measured on a developer's machine on 2026-12-30, with one API pod, no replica and no limit on its CPU. They
show that the suite works and where to look; they are not figures for production.

| What | Result |
|---|---|
| Generating 200,000 eagles | 81 s |
| The board-db service's first start on 200,000 eagles, which runs the initial build | 88 s |
| The same on 20,000 eagles | 38 s |
| `open-board`, 10 clients, 20,000 eagles | first result: median 29 ms, 95th percentile 88 ms |
| `change-latency`, 5 probes and 10 watchers | change to client: median 152 to 179 ms; the write itself: median 28 to 74 ms |
| `hold-boards`, 30 clients with 2 boards, 20 changes a second | first result: median 491 ms, 95th percentile 3.2 s |
| `reconnect-storm`, 30 clients with 2 boards | all boards back: median 495 ms, 95th percentile 659 ms |

The initial build measured on INT took 88 seconds for 213,609 eagles. **A build far slower than that for the
same number of eagles means the database was not prepared as section 7 says.** The first runs of this suite
loaded the data without a vacuum and built at once: 2,434 seconds for 200,000 eagles. Question 53 of the open
production questions has the cause.

**Not run as intended:** `large-statement` ran with a loop that called `board.sync_queued_eagles` once a
second, not with the board-db service, so its times are not the service's. It is to be run again with the
service draining the queue.

**Not explained yet:** opening a board got ten times slower under 20 changes a second. The suite shows it;
which stage of the map it is in was not looked into.

## 9. To fill in the actual repo

- The environment the suite runs in: its database, how its data is produced, and whether it has a replica.
- The shape of the real data: how many wolves there are and how many eagles one holds, and the same for
  elephants. The generator's numbers (50 eagles to a wolf, 5 to an elephant) are guesses, and the time of
  every sync depends on them.
- The operations in `k6/lib/documents.js`, made equal to what the real client sends.
- The baselines, from runs in that environment. None is kept here.
- Whether a short run belongs in the build pipeline, and which scenario.
