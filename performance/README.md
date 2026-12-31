# The performance suite

It answers one kind of question: **how long does it take, and did my change make it slower?** Read
`docs/09-latency-stages-and-measurement.md` first. Each scenario here measures named stages of that map.

**A number from one environment says nothing about another.** A local run compares a change with its baseline on
the same machine. To learn what production does, run the suite in an environment built like production.

## 1. What is here

| Path | What it is |
|---|---|
| `data/generate-source-data.sql` | Fills empty source tables with any number of eagles. The same input always gives the same data. |
| `writer/source-writer.mjs` | A small HTTP server that changes source rows on request, so a scenario can time a change. **It writes to the source tables.** |
| `k6/scenarios/` | One file for each question. |
| `k6/lib/` | What the scenarios share: the socket, the operations, the board catalog, the settings. |
| `Dockerfile` | Builds the image of the API service that the runs measure (section 7). |
| `run.mjs` | Runs one scenario, records the result, and compares it with the baseline. |
| `baselines/<environment>/` | The result each scenario is compared with, one file for each scenario. The first run with `--save-baseline` creates the folder. Commit it. |
| `results/` | Every run's result, and k6's own summary beside it (`.k6.json`). Git ignores them. |

## 2. The scenarios

There is one file for each of these seven. The last column names the stages of
`docs/09-latency-stages-and-measurement.md`.

| Scenario | The question | Its own measurements | Map stages |
|---|---|---|---|
| `open-board` | How long does a board take to open? | `board_first_result_ms`, `board_first_result_bytes` | A1 to A3, B6, B7, B9 |
| `change-latency` | How long does a change take from the source table to a client? | `source_write_ms`, `change_to_client_ms` | B1 and B2, then B3 to B9 |
| `hold-boards` | What does it cost to keep many boards open, and the counts of closed boards, while data changes? With a long `DURATION_S` it shows whether memory grows. | `board_updates`, `board_update_bytes`, `count_first_result_ms`, `count_updates`, memory before and after | A3, B5 to B9 |
| `large-statement` | What happens to an open board when one statement changes many eagles? | `bulk_statement_ms`, `bulk_first_update_ms`, `bulk_settled_ms`, `bulk_updates` | B1, the queue |
| `reconnect-storm` | What happens when every client reconnects at once? | `reconnect_first_result_ms` | A1 to A3, B6, B7 |
| `change-query` | What does a user cost who keeps changing the grouping, sort and filters, with the filter panel open? One change in three is replaced before its result is used. | `board_first_result_ms`, `filter_options_first_result_ms`, `query_changes`, `query_changes_abandoned` | A1 to A3, B6, B7, B9 |
| `scroll-eagles` | What does it cost to show the rows of a board (watch each eagle's version, fetch it, search), and how fast does a changed eagle reach the screen? | `eagle_watch_ms`, `eagle_fetch_ms`, `search_first_result_ms`, `version_change_to_client_ms`, `eagle_refetch_ms` | B3 to B9, for one eagle |

A time that ends in `..._to_client_ms` starts when the writer's statement has ended, its commit included.

Every scenario fails when an operation returned an error, when a first result did not arrive in time, or when
a socket failed. `change-latency` and `scroll-eagles` also fail when a change did not reach the client before the
next one was sent, and `large-statement` when the board got no new result. Discard the numbers of a failed run.

**The boards have filters.** The catalog (`k6/lib/boards.js`) gives its boards ten sets of filters in turn. The first
is empty. The others hold one kind of condition each: a list of values that also accepts a missing value, a
yes-or-no list, a text search, a range of times, an area, the time-critical filter, conditions on the moose, a
policy with an approval, and a list of hornets. `BOARD_FILTERS=none` removes them, to measure the unfiltered board
alone. The boards that `change-latency` changes, and the boards of `large-statement` and `scroll-eagles`, are not
from the catalog and have no filter.

**Every operation of the API is used by a scenario,** except the two plain lookups `bankEagleIds`
and `eaglePlanningNames`.

**What the numbers include:**

- They end when k6 receives the message. Measure the client's own work after that (stage B10) in the browser.
- They hold the delay of a replica (B3) when the API service of the environment reads one.
- `reconnect-storm` measures what follows an outage of change polling, not the outage.

## 3. What a run needs

1. **A database that may be written to,** with the source tables, the generated data and the board schema.
   The writer refuses a database whose comment is not the marker (section 7).
2. **The API service** reading that database, or its replica.
3. **The database service,** for `large-statement`: it drains the queue. Start it on this database as section 7
   says.
4. **The writer,** for `change-latency`, `large-statement`, `scroll-eagles` (unless `PROBE_EVERY_S` is 0), and
   `hold-boards` with `CHURN_PER_S` above 0. Run it for the others too: the runner asks it what data the database
   holds, and without it the result has no `dataset`.
5. **k6,** as a program on the machine or as its Docker image.
6. **`npm install`** at the repository root: the writer uses the `pg` package.

## 4. Settings

All are environment variables. The first group is for the scenarios: `run.mjs` passes it on to k6. The second group
is for `run.mjs` itself, and the third for the writer.

| Variable | Default | Meaning |
|---|---|---|
| `SERVICE_WS_URL` | `ws://host.docker.internal:8090/graphql` | Where k6 reaches the API service. The default is for k6 in Docker; for a k6 program set `ws://127.0.0.1:8090/graphql`. |
| `WRITER_URL` | `http://host.docker.internal:9500` | Where k6 reaches the writer. For a k6 program set `http://127.0.0.1:9500`. |
| `CHARACTER_TYPE` | `OPERATIONAL` | The `characterType` every operation sends. |
| `EAGLES` | 200000 | The number the data was generated with. Always set it to that number: the board catalog is computed from it, and a wrong value gives empty boards. |
| `USERS`, `DURATION_S`, `RAMP_S` | 10, 60, 10 | Clients, how long they stay, and over how long they arrive, in seconds. `large-statement` has one client and reads none of the three. With its probe on, give `scroll-eagles` at most 200 `USERS`: above that, two clients change the same eagle. |
| `FIRST_RESULT_TIMEOUT_S` | 60 | How long a client waits for a first result before it counts as one that never arrived. |
| `BOARD_SIZE` | `mixed` | `small` (about 50 eagles), `medium` (`EAGLES` / 200), `large` (`EAGLES` / 20, up to the result limit) or `mixed`. |
| `DISTINCT_BOARDS` | 50 | How many different boards the clients choose from. 1 puts every client on one shared query. |
| `BOARD_FILTERS` | `mixed` | `mixed`: the boards take the catalog's filters in turn. `none`: no board has a filter. |
| `BOARDS_PER_USER` | 1 | `hold-boards` and `reconnect-storm`: boards each client holds open. |
| `COUNTS_PER_USER` | 2 | `hold-boards`: closed boards each client holds the count of. |
| `THINK_MS` | 2000 or 500 | `change-query` (2000): the time between two changes. `open-board` (500): how long a board stays open after its first result. |
| `ABANDON_AFTER_MS` | 10 | `change-query`: the time after which every third change is replaced. A query that answers sooner is not abandoned; `query_changes_abandoned` says how many were. |
| `VIEWPORT_ROWS`, `SCROLL_EVERY_S` | 30, 2 | `scroll-eagles`: the rows on the screen, and how often the client moves on to the next rows. |
| `CHURN_PER_S` | 0 | `change-latency` and `hold-boards`: single-eagle changes a second that the writer makes in the background. |
| `PROBES`, `PROBE_EVERY_S` | 5, 2 | `change-latency`: the clients that time changes, at most 24, and how often each changes an eagle. In `scroll-eagles` every client changes its first eagle every `PROBE_EVERY_S` seconds (default 5; 0 turns it off, and the writer is then not needed). |
| `BULK_EAGLES`, `QUIET_S`, `MAX_WAIT_S` | 5000, 15, 600 | `large-statement`: eagles in the one statement, how many seconds without a result count as settled, and after how many seconds the run ends in any case. The statement changes the eagles of one owl, and an owl holds `EAGLES` / 20. |
| `AFTER_STORM_S` | 60 | `reconnect-storm`: how long the clients stay after they reconnected. |

| Variable | Default | Meaning |
|---|---|---|
| `K6` | `docker` | `docker`, or the path of a k6 program. |
| `K6_IMAGE` | `grafana/k6:latest` | The image used when `K6` is `docker`. Name a fixed version when you compare runs over time. |
| `SERVICE_METRICS_URLS` | `http://127.0.0.1:8090/metrics` | The `/metrics` address of each API pod, separated by commas, as seen from where `run.mjs` runs. |
| `WRITER_URL_FROM_HERE` | `http://127.0.0.1:9500` | The writer, as seen from where `run.mjs` runs. |
| `PERFORMANCE_ENVIRONMENT` | `local` | The name of the folder under `baselines/`. |
| `PERFORMANCE_TOLERANCE` | 0.25 | How much worse than the baseline a 95th percentile may be before the run fails: 0.25 is 25%. |

| Variable | Default | Meaning |
|---|---|---|
| `PERFORMANCE_PRIMARY_URL` | required | The primary database the writer changes. |
| `PERFORMANCE_DATABASE_MARKER` | `herd-disposable-test` | The comment the database must have. The writer does not start without it (section 7). |

The writer's port is an argument, not a variable: `--port 9500`, which is the default.

## 5. Running

```
EAGLES=20000 node performance/run.mjs change-latency
EAGLES=20000 node performance/run.mjs change-latency --save-baseline
```

The commands of this document are for a POSIX shell, such as Git Bash. `EAGLES` is the number of section 7.

The result file holds the settings that were set, the revision, what data the database held, k6's measurements
(median, 95th percentile and maximum of each time), and **what the service measured itself in the same period**
(`serviceSide`): the mean of each duration metric and the increase of each counter, added over all pods. Read both
sides together: a slow `board_first_result_ms` with a fast `eagles_bff_query_fetch_duration_mean_ms` means the time
went somewhere else than the database.

**Before and after a change:** save a baseline on the old revision, make the change, build the service again and run
again with the same settings. The run prints the 95th percentile of each time beside its baseline and fails when one
got worse by more than the tolerance. A baseline is saved only from a run in which every check of section 2 passed.
Run each side more than once: two runs of unchanged code differ.

## 6. Adding to the suite

- **A filter, grouping or sort:** add it to `FILTERS`, `GROUPINGS` or `SORTS` in `k6/lib/boards.js`. Every
  scenario that takes boards from the catalog then uses it. Check that the filter keeps eagles of the generated
  data.
- **An operation:** add its text to `k6/lib/documents.js`, equal to what the client sends
  (`packages/client/src/transport/herd-api.ts`). For a subscription add its measurements and one function to
  `k6/lib/client.js`, like `subscribeToBoardCount`: the shared `subscribe` records the first result and counts
  the updates and the errors. Send a query or a mutation with `socket.request`, as `scroll-eagles` does.
- **A scenario:** one file in `k6/scenarios/`. `run.mjs` finds it by its name. Start it with the question it
  answers and its measurements, spread `CORRECTNESS_THRESHOLDS` into its thresholds, and add it to the table
  of section 2. Name a time `..._ms`: only those are compared with the baseline.
- **A setting:** read it in the scenario, and add its name to `scenarioSettingNames` in `run.mjs`, or the
  runner does not pass it on.
- **A change to the data:** `data/generate-source-data.sql`. Then save every baseline again.

## 7. Preparing a database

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

The generator ends with `VACUUM ANALYZE`. After you load data in any other way, run one too, so that every run starts
from tables in the same state.

**For `large-statement`, let the database service install the board schema.** Leave out the last command above: the
service applies the migrations itself, and fails when the `board` schema is already there. It then stays up and
drains the queue:

```
npm run build:board-db
HERD_BOARD_DB_PRIMARY_URL_OPR=postgres://postgres@127.0.0.1:55440/postgres node packages/board-db/dist/main.js
```

Then the API service, built from the committed code, and the writer:

```
git archive HEAD | docker build -f performance/Dockerfile -t herd-board-service:performance -
docker run -d --name herd-performance-api -p 127.0.0.1:8090:3000 \
  -e HERD_PG_URL=postgres://postgres@host.docker.internal:55440/postgres herd-board-service:performance

PERFORMANCE_PRIMARY_URL=postgres://postgres@127.0.0.1:55440/postgres node performance/writer/source-writer.mjs
```

The Docker image holds the last commit: commit a change before you build the image that measures it.

`scripts/database.mjs up` marks the database with the comment `herd-disposable-test`. The writer checks for
it. In another environment, mark the database that may be written to with `COMMENT ON DATABASE` and give the
same text in `PERFORMANCE_DATABASE_MARKER`. **Never mark a database that holds real data.**
