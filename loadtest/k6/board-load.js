// Board load test, the same workload against either system (SYSTEM=before|after).
//
// Every simulated client (a "station") opens one socket and BOARDS boards drawn from the shared catalog, then keeps
// them open until the end. Optional per-client work: the details of its first board's visible window with the
// version/change feed (DETAILS=1), map data for all its boards (MAP=1), a search on its first board (SEARCH=1).
// A probe client (PROBE=1) changes a known eagle through the injector every PROBE_EVERY_S seconds and times how long
// each system takes to deliver the change: board regrouping and item change feed.
//
// Supply a local synthetic catalog through CATALOG_DIR. Comparative execution is unavailable.
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import { setTimeout } from 'k6/timers';
import { GqlSocket } from './lib/gql.js';
import { buildPool, boardSpec } from './lib/catalog.js';
import { SYSTEMS } from './lib/systems.js';

const env = (name, fallback) => (__ENV[name] !== undefined && __ENV[name] !== '' ? __ENV[name] : fallback);
const SYSTEM = env('SYSTEM', 'after');
if (SYSTEM !== 'after') throw new Error('UNSUPPORTED: standalone Herd has no comparative baseline application');
const URLS = {
  before: { ws: 'ws://proxy:8080/graphql', http: 'http://proxy:8080/graphql' },
  after: { ws: 'ws://herd-proxy:8090/graphql', http: 'http://herd-proxy:8090/graphql' },
};
const settings = {
  users: Number(env('USERS', 10)),
  boards: Number(env('BOARDS', 5)),
  durationS: Number(env('DURATION_S', 120)),
  rampS: Number(env('RAMP_S', 30)),
  limit: Number(env('LIMIT', 500)),
  grouping: env('GROUPING', 'mix'),
  sort: env('SORT', 'mix'),
  filters: env('FILTERS', 'mix'),
  catalog: env('CATALOG', 'load'),
  details: env('DETAILS', '0') === '1',
  map: env('MAP', '0') === '1',
  search: env('SEARCH', '0') === '1',
  probe: env('PROBE', '1') === '1',
  probeEveryS: Number(env('PROBE_EVERY_S', 15)),
  // Filter options on demand (client 2026-11-19): every user opens the filter panel of one of its boards every
  // OPTIONS_EVERY_S seconds, first after a random offset; 0 = the old behaviour, options for every board at open.
  optionsEveryS: Number(env('OPTIONS_EVERY_S', 60)),
  injector: env('INJECTOR', 'http://host.docker.internal:9500'),
  seed: Number(env('SEED', 7)),
  visible: Number(env('VISIBLE', 70)),
};
const system = SYSTEMS[SYSTEM];
const urls = { ws: env('WS_URL', URLS[SYSTEM].ws), http: env('HTTP_URL', URLS[SYSTEM].http) };
const catalogDir = env('CATALOG_DIR', '/catalog');
const pool = buildPool(
  JSON.parse(open(`${catalogDir}/load-boards.json`)),
  JSON.parse(open(`${catalogDir}/golden-boards.json`)),
  settings.catalog,
);
const holdMs = (settings.rampS + settings.durationS) * 1000;

export const options = {
  scenarios: {
    clients: {
      executor: 'per-vu-iterations',
      vus: settings.users,
      iterations: 1,
      maxDuration: `${settings.rampS + settings.durationS + 120}s`,
      exec: 'client',
      gracefulStop: '30s',
    },
    ...(settings.probe
      ? {
          probe: {
            executor: 'per-vu-iterations',
            vus: 1,
            iterations: 1,
            maxDuration: `${settings.rampS + settings.durationS + 120}s`,
            exec: 'probe',
            startTime: `${Math.min(settings.rampS, 30)}s`,
            gracefulStop: '30s',
          },
        }
      : {}),
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
  setupTimeout: '120s',
  thresholds: {
    boards_opened: [`count>=${settings.users * settings.boards}`],
    boards_painted: [`count>=${settings.users * settings.boards}`],
    board_errors: ['count==0'],
    socket_errors: ['count==0'],
    details_errors: ['count==0'],
    map_errors: ['count==0'],
    search_errors: ['count==0'],
    options_errors: ['count==0'],
    probe_missed: ['count==0'],
    probe_write_errors: ['count==0'],
    board_first_paint_ms: [`p(95)<${Number(env('FIRST_PAINT_P95_MS', 5000))}`],
    ...(settings.probe ? { probe_board_refresh_ms: [`p(95)<${Number(env('CHANGE_P95_MS', 2000))}`] } : {}),
  },
};

// ---- metrics ----------------------------------------------------------------------------------------------------
const wsConnect = new Trend('ws_connect_ms', true);
const firstPaint = new Trend('board_first_paint_ms', true);
const firstPaintBytes = new Trend('board_first_paint_bytes');
const boardsOpened = new Counter('boards_opened');
const boardsPainted = new Counter('boards_painted');
const paintedRate = new Rate('boards_painted_rate');
const boardErrors = new Counter('board_errors');
const boardUpdates = new Counter('board_updates');
const boardUpdateBytes = new Counter('board_update_bytes');
// BOARD_ROWS=1 only: snapshot chunks after the first, and the time from opening a board to its last chunk.
const snapshotBytes = new Counter('board_snapshot_bytes');
const snapshotComplete = new Trend('board_snapshot_complete_ms', true);
const statusEvents = new Counter('board_status_events');
const staleEvents = new Counter('board_stale_events');
const unknownSelections = new Counter('unknown_selection_errors');
const socketDisconnects = new Counter('socket_disconnects');
const optionsFirst = new Trend('options_first_ms', true);
const optionsErrors = new Counter('options_errors');
const detailsMs = new Trend('details_ms', true);
const detailsBytes = new Counter('details_bytes');
const detailsErrors = new Counter('details_errors');
const feedEvents = new Counter('feed_events');
const feedRefetchMs = new Trend('feed_refetch_ms', true);
const mapMs = new Trend('map_load_ms', true);
const mapBytes = new Counter('map_bytes');
const mapErrors = new Counter('map_errors');
const searchMs = new Trend('search_ms', true);
const searchErrors = new Counter('search_errors');
const socketErrors = new Counter('socket_errors');
const wsBytes = new Counter('ws_bytes_received');
const wsMessages = new Counter('ws_messages_received');
const probeBoardMs = new Trend('probe_board_refresh_ms', true);
const probeFeedMs = new Trend('probe_feed_ms', true);
const probeMissed = new Counter('probe_missed');
const probeWriteErrors = new Counter('probe_write_errors');
const probeWriteAck = new Trend('probe_write_ack_ms', true);

const tags = { system: SYSTEM };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function setup() {
  for (const metric of [
    boardErrors,
    socketErrors,
    detailsErrors,
    mapErrors,
    searchErrors,
    probeMissed,
    probeWriteErrors,
    staleEvents,
    unknownSelections,
    socketDisconnects,
    optionsErrors,
  ])
    metric.add(0, tags);
}

// ---- a station --------------------------------------------------------------------------------------------------
export function client() {
  const virtualUser = __VU;
  const staggerMs = settings.users > 1 ? ((virtualUser - 1) * settings.rampS * 1000) / settings.users : 0;
  const endAt = Date.now() + holdMs;
  const scenarioContext = { httpUrl: urls.http };

  setTimeout(() => {
    const connectStarted = Date.now();
    const socket = new GqlSocket(
      urls.ws,
      { userId: `load-station-${virtualUser}`, station: `station-${virtualUser}` },
      (ready) => {
        wsConnect.add(Date.now() - connectStarted, tags);
        for (let boardIndex = 0; boardIndex < settings.boards; boardIndex += 1)
          openOne(scenarioContext, ready, virtualUser, boardIndex);
        if (settings.optionsEveryS > 0) panelsOnDemand(scenarioContext, ready, virtualUser, endAt);
      },
      {
        onError: () => socketErrors.add(1, tags),
        onClose: (code) => {
          if (code !== 1000) socketDisconnects.add(1, { ...tags, code: String(code) });
        },
        onMessage: (bytes) => {
          wsBytes.add(bytes, tags);
          wsMessages.add(1, tags);
        },
      },
    );
    setTimeout(() => socket.close(), Math.max(1000, endAt - Date.now()));
  }, staggerMs);
}

function openPanel(scenarioContext, socket, spec) {
  system.openOptions(
    scenarioContext,
    socket,
    spec,
    (ms) => optionsFirst.add(ms, tags),
    () => optionsErrors.add(1, tags),
  );
}

/** One filter panel every optionsEveryS seconds, cycling through the user's boards (the panel stays open). */
function panelsOnDemand(scenarioContext, socket, virtualUser, endAt) {
  const everyMs = settings.optionsEveryS * 1000;
  let index = 0;
  const next = (delayMs) => {
    if (Date.now() + delayMs >= endAt) return;
    setTimeout(() => {
      openPanel(scenarioContext, socket, boardSpec(pool, virtualUser, index % settings.boards, settings));
      index += 1;
      next(everyMs);
    }, delayMs);
  };
  next(Math.floor(Math.random() * everyMs));
}

function openOne(scenarioContext, socket, virtualUser, index) {
  const spec = boardSpec(pool, virtualUser, index, settings);
  const boardId = `s${virtualUser}-b${index}`;
  const opened = Date.now();
  let painted = false;
  boardsOpened.add(1, tags);
  if (settings.optionsEveryS <= 0) openPanel(scenarioContext, socket, spec);
  system.openBoard(socket, spec, boardId, {
    onResult: (result, bytes) => {
      if (!painted && result) {
        painted = true;
        firstPaint.add(Date.now() - opened, tags);
        firstPaintBytes.add(bytes, tags);
        boardsPainted.add(1, tags);
        paintedRate.add(true, tags);
        followUps(scenarioContext, socket, spec, boardId, index, result).catch(() => {});
      } else {
        boardUpdates.add(1, tags);
        boardUpdateBytes.add(bytes, tags);
      }
    },
    onSnapshotChunk: (bytes, complete) => {
      snapshotBytes.add(bytes, tags);
      if (complete) snapshotComplete.add(Date.now() - opened, tags);
    },
    onStatus: (_bytes, stale) => {
      statusEvents.add(1, tags);
      if (stale) staleEvents.add(1, tags);
    },
    onError: (error) => {
      boardErrors.add(1, tags);
      if (String(error).includes('UNKNOWN_SELECTION')) unknownSelections.add(1, tags);
    },
  });
  // A board that never paints counts as a failure at the end.
  setTimeout(() => {
    if (!painted) paintedRate.add(false, tags);
  }, holdMs - 1000);
}

async function followUps(scenarioContext, socket, spec, boardId, index, result) {
  if (settings.details && index === 0 && result.ids.length) {
    const visible = result.ids.slice(0, settings.visible);
    const started = Date.now();
    try {
      detailsBytes.add(await system.details(scenarioContext, visible, socket), tags);
      detailsMs.add(Date.now() - started, tags);
      await system.watch(scenarioContext, socket, visible, async (changed) => {
        feedEvents.add(changed.length, tags);
        const refetchStarted = Date.now();
        try {
          detailsBytes.add(await system.details(scenarioContext, changed, socket), tags);
          feedRefetchMs.add(Date.now() - refetchStarted, tags);
        } catch (followUpsError) {
          detailsErrors.add(1, tags);
        }
      });
    } catch (followUpsError) {
      detailsErrors.add(1, tags);
    }
  }
  if (settings.map && result.ids.length) {
    const started = Date.now();
    try {
      mapBytes.add(await system.map(scenarioContext, socket, result.ids), tags);
      mapMs.add(Date.now() - started, tags);
    } catch (followUpsError) {
      mapErrors.add(1, tags);
    }
  }
  if (settings.search && index === 0 && result.ids.length) {
    const started = Date.now();
    system.search(
      scenarioContext,
      socket,
      spec,
      boardId,
      result.ids,
      '1',
      () => searchMs.add(Date.now() - started, tags),
      () => searchErrors.add(1, tags),
    );
  }
}

// ---- the probe: change → client ---------------------------------------------------------------------------------
export function probe() {
  const info = http.get(`${settings.injector}/probe`).json();
  const eagleId = info.eagleId;
  const endAt = Date.now() + holdMs - Math.min(settings.rampS, 30) * 1000 - 5000;
  const scenarioContext = { httpUrl: urls.http };
  let pendingBoard = null; // { expected, since }
  let pendingFeed = null;

  const socket = new GqlSocket(urls.ws, { userId: 'probe', station: 'probe' }, async (ready) => {
    const spec = {
      selection: { eagleIds: [eagleId] },
      groupBy: ['CLAN'],
      sort: null,
      filters: {},
      limit: 500,
    };
    system.openBoard(
      ready,
      spec,
      'probe-board',
      {
        onResult: (result) => {
          if (pendingBoard && result && result.keys.indexOf(pendingBoard.expected) >= 0) {
            probeBoardMs.add(Date.now() - pendingBoard.since, tags);
            pendingBoard = null;
          }
        },
        onError: () => {},
      },
      true,
    );
    try {
      if (SYSTEM === 'after') await system.details(scenarioContext, [eagleId], ready);
      await system.watch(scenarioContext, ready, [eagleId], (changed) => {
        if (pendingFeed && changed.indexOf(eagleId) >= 0) {
          probeFeedMs.add(Date.now() - pendingFeed.since, tags);
          pendingFeed = null;
        }
      });
    } catch (socketError) {
      // the board probe still runs
    }
    await sleep(5000);
    while (Date.now() < endAt) {
      if (pendingBoard) probeMissed.add(1, { ...tags, probe: 'board' });
      if (pendingFeed) probeMissed.add(1, { ...tags, probe: 'feed' });
      // Register the obligation BEFORE the write: a fast push can beat the HTTP acknowledgement.
      const since = Date.now();
      const expected = `probe-${since}-${__VU}`;
      pendingBoard = { expected, since };
      pendingFeed = { since };
      const response = http.post(`${settings.injector}/touch?value=${expected}`);
      if (response.status !== 200) probeWriteErrors.add(1, tags);
      probeWriteAck.add(Date.now() - since, tags);
      await sleep(settings.probeEveryS * 1000);
    }
    if (pendingBoard) probeMissed.add(1, { ...tags, probe: 'board' });
    if (pendingFeed) probeMissed.add(1, { ...tags, probe: 'feed' });
    ready.close();
  });
  void socket;
}

export function handleSummary(data) {
  const name = env('RUN_NAME', `${SYSTEM}-${settings.users}x${settings.boards}`);
  return {
    [`${env('RESULTS_DIR', '/results')}/${name}.json`]: JSON.stringify(
      {
        settings: {
          ...settings,
          system: SYSTEM,
          name,
          plannedBoards: settings.users * settings.boards,
          latencyOrigin: 'before injector HTTP write request; probe_write_ack_ms recorded separately',
          payloadByteMetric:
            'text-length estimate; use native data_received and Docker NetIO for transport totals',
          reconnectPolicy:
            'k6 sockets do not reconnect; recovery is measured by the real-client failure probe',
        },
        metrics: data.metrics,
      },
      null,
      1,
    ),
    stdout: `${name}: painted ${(data.metrics.boards_painted || { values: { count: 0 } }).values.count}/${settings.users * settings.boards} planned, opened ${(data.metrics.boards_opened || { values: { count: 0 } }).values.count}, first paint p95 ${
      data.metrics.board_first_paint_ms ? Math.round(data.metrics.board_first_paint_ms.values['p(95)']) : '-'
    } ms\n`,
  };
}
