// What does it cost to show the rows of a board, and how fast does a changed eagle reach the screen?
//
// The board gives only eagle ids. For each row on the screen the client watches the eagle's version and fetches
// the eagle. Each client here opens the board of one fox as a list of rows, then:
//
//   - shows VIEWPORT_ROWS rows, and every SCROLL_EVERY_S seconds moves on to the next rows: it stops watching
//     the rows that left the screen, watches the new ones and fetches them;
//   - searches its eagles once by a part of a moose code, and keeps the search open;
//   - keeps its first eagle on the screen, asks the writer every PROBE_EVERY_S seconds to change it, times the
//     arrival of the new version, and fetches the eagle again. PROBE_EVERY_S=0 leaves this out, and the writer
//     is then not needed.
//
//   eagle_watch_ms               the request that changes which eagles are watched
//   eagle_fetch_ms               fetching the rows that came onto the screen
//   search_first_result_ms       the search
//   version_change_to_client_ms  from the end of the writer's statement until the new version arrived
//   eagle_refetch_ms             fetching the one changed eagle
//
// Clients with the same fox change the same eagle, so use at most 200 USERS when the probe is on.
//
// Map: stages B1 and B2, then B3 to B9 of docs/09-latency-stages-and-measurement.md, for one eagle instead of a board.
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import { clearInterval, setInterval, setTimeout } from 'k6/timers';
import { foxRowsBoardQuery } from '../lib/boards.js';
import {
  CORRECTNESS_THRESHOLDS,
  openSocket,
  operationErrors,
  subscribeToBoard,
  subscribeToEagleSearch,
} from '../lib/client.js';
import {
  EAGLES_QUERY,
  ENTITY_VERSION_CHANGES_SUBSCRIPTION,
  UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
} from '../lib/documents.js';
import { payloadOf } from '../lib/graphql-socket.js';
import { settings } from '../lib/settings.js';

const FOX_COUNT = 200;
const SEARCH_TEXT = 'A';
const WATCH_RETRY_MS = 100;
const viewportRows = Number(__ENV.VIEWPORT_ROWS || 30);
const scrollEverySeconds = Number(__ENV.SCROLL_EVERY_S || 2);
const probeEverySeconds = Number(__ENV.PROBE_EVERY_S || 5);
const holdMs = (settings.rampSeconds + settings.durationSeconds) * 1000;
const eagleWatchMs = new Trend('eagle_watch_ms', true);
const eagleFetchMs = new Trend('eagle_fetch_ms', true);
const eagleRefetchMs = new Trend('eagle_refetch_ms', true);
const versionChangeToClientMs = new Trend('version_change_to_client_ms', true);
const eaglesFetched = new Counter('eagles_fetched');
const changesSent = new Counter('changes_sent');
const changesNotDelivered = new Counter('changes_not_delivered');

export const options = {
  scenarios: {
    clients: {
      executor: 'per-vu-iterations',
      vus: settings.users,
      iterations: 1,
      maxDuration: settings.rampSeconds + settings.durationSeconds + 60 + 's',
    },
  },
  thresholds: { ...CORRECTNESS_THRESHOLDS, changes_not_delivered: ['count==0'] },
};

export default function () {
  const startDelayMs = ((__VU - 1) / settings.users) * settings.rampSeconds * 1000;

  setTimeout(() => {
    openSocket((socket) => {
      subscribeToBoard(
        socket,
        'board-' + __VU,
        foxRowsBoardQuery(((__VU - 1) % FOX_COUNT) + 1),
        (isFirst, raw) => {
          if (isFirst) showEagles(socket, payloadOf(raw).data.board.result.eagleIds);
        },
      );
      setTimeout(() => socket.close(), holdMs - startDelayMs);
    });
  }, startDelayMs);
}

function showEagles(socket, eagleIds) {
  if (eagleIds.length < 2) {
    operationErrors.add(1);
    return;
  }

  const [probeEagleId, ...rowEagleIds] = eagleIds;
  const versions = new Map();
  let shownEagleIds = [];
  let firstRowIndex = 0;
  let pendingChange;

  const request = (document, variables, durationMs) => {
    const requestedAt = Date.now();

    return socket.request(document, variables).then((data) => {
      durationMs.add(Date.now() - requestedAt);
      return data;
    });
  };

  const fetchEagles = (ids, durationMs) =>
    request(EAGLES_QUERY, { characterType: settings.characterType, ids }, durationMs).then(
      (data) => eaglesFetched.add(data.eaglesByIds.length),
      () => {
        if (!socket.closed) operationErrors.add(1);
      },
    );

  const settlePendingChange = () => {
    if (pendingChange?.versionArrivedAt === undefined || pendingChange.statementMs === undefined) return;

    versionChangeToClientMs.add(
      Math.max(pendingChange.versionArrivedAt - pendingChange.requestedAt - pendingChange.statementMs, 0),
    );
    pendingChange = undefined;
    fetchEagles([probeEagleId], eagleRefetchMs);
  };

  const watchEagles = (idsToWatch, idsToUnwatch, triesLeft) =>
    request(
      UPDATE_ENTITY_VERSION_SUBSCRIPTIONS_MUTATION,
      { entitiesToWatch: idsToWatch.map((id) => ({ id })), entityIdsToUnwatch: idsToUnwatch },
      eagleWatchMs,
    ).catch((reason) => {
      // The version stream is started just before the first request and may not be open yet.
      if (triesLeft > 0 && String(reason).includes('STREAM_REQUIRED')) {
        return new Promise((resolve) => setTimeout(resolve, WATCH_RETRY_MS)).then(() =>
          watchEagles(idsToWatch, idsToUnwatch, triesLeft - 1),
        );
      }
      if (!socket.closed) operationErrors.add(1);
    });

  const showRowsFrom = (rowIndex) => {
    const nextEagleIds = [];

    for (let offset = 0; offset < Math.min(viewportRows, rowEagleIds.length); offset++) {
      nextEagleIds.push(rowEagleIds[(rowIndex + offset) % rowEagleIds.length]);
    }

    const idsToWatch = nextEagleIds.filter((id) => !shownEagleIds.includes(id));
    const idsToUnwatch = shownEagleIds.filter((id) => !nextEagleIds.includes(id));

    shownEagleIds = nextEagleIds;
    if (!idsToWatch.length && !idsToUnwatch.length) return;
    watchEagles(idsToWatch, idsToUnwatch, 20);
    if (idsToWatch.length) fetchEagles(idsToWatch, eagleFetchMs);
  };

  socket.operate(
    ENTITY_VERSION_CHANGES_SUBSCRIPTION,
    { characterType: settings.characterType },
    {
      onNext: (raw) => {
        const payload = payloadOf(raw);

        if (payload.errors) {
          operationErrors.add(1);
          return;
        }
        for (const { id, version } of payload.data.entityVersionChanges) {
          const isNewVersionOfProbe = id === probeEagleId && versions.has(id) && versions.get(id) !== version;

          versions.set(id, version);
          if (isNewVersionOfProbe && pendingChange && pendingChange.versionArrivedAt === undefined) {
            pendingChange.versionArrivedAt = Date.now();
            settlePendingChange();
          }
        }
      },
      onError: () => operationErrors.add(1),
    },
  );

  watchEagles([probeEagleId], [], 20).then(() => fetchEagles([probeEagleId], eagleFetchMs));
  showRowsFrom(firstRowIndex);
  subscribeToEagleSearch(socket, eagleIds, SEARCH_TEXT);

  const scrollTimer = setInterval(() => {
    if (socket.closed) return clearInterval(scrollTimer);
    firstRowIndex += viewportRows;
    showRowsFrom(firstRowIndex);
  }, scrollEverySeconds * 1000);

  if (probeEverySeconds <= 0) return;

  const probeTimer = setInterval(() => {
    if (socket.closed) return clearInterval(probeTimer);
    if (!versions.has(probeEagleId)) return;
    if (pendingChange) changesNotDelivered.add(1);

    const change = { requestedAt: Date.now() };

    pendingChange = change;
    changesSent.add(1);
    http.asyncRequest('POST', `${settings.writerUrl}/touch?eagleId=${probeEagleId}`).then((response) => {
      change.statementMs = response.json('statementMs');
      if (pendingChange === change) settlePendingChange();
    });
  }, probeEverySeconds * 1000);
}
