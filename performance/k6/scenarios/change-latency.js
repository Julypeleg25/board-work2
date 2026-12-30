// How long does a change take from the source table to a client?
//
// PROBES clients each watch the board of one wolf. Each asks the writer, every PROBE_EVERY_S seconds, to change one
// eagle of that wolf, and times the arrival of the new result. USERS other clients hold boards open meanwhile, as
// the load under which the time is measured.
//
//   source_write_ms       the writer's UPDATE statement, with the board's trigger inside it   (stage B1)
//   change_to_client_ms   from that statement's end until the new result arrived              (stages B2 to B9)
//
// Both use durations and one clock (k6's), never two clocks. PROBES must be at most 24.
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';
import { setInterval, setTimeout } from 'k6/timers';
import { boardQuery, wolfBoardQuery } from '../lib/boards.js';
import { CORRECTNESS_THRESHOLDS, openSocket, subscribeToBoard } from '../lib/client.js';
import { settings } from '../lib/settings.js';

const probes = Number(__ENV.PROBES || 5);
const probeEverySeconds = Number(__ENV.PROBE_EVERY_S || 2);
const churnPerSecond = Number(__ENV.CHURN_PER_S || 0);
const holdMs = (settings.rampSeconds + settings.durationSeconds) * 1000;
const sourceWriteMs = new Trend('source_write_ms', true);
const changeToClientMs = new Trend('change_to_client_ms', true);
const changesSent = new Counter('changes_sent');
const changesNotDelivered = new Counter('changes_not_delivered');

if (probes > 24) throw new Error('PROBES must be at most 24');

export const options = {
  scenarios: {
    watchers: {
      executor: 'per-vu-iterations',
      vus: settings.users,
      iterations: 1,
      exec: 'watch',
      maxDuration: holdMs / 1000 + 60 + 's',
    },
    probes: {
      executor: 'per-vu-iterations',
      vus: probes,
      iterations: 1,
      exec: 'probe',
      maxDuration: holdMs / 1000 + 60 + 's',
    },
  },
  thresholds: { ...CORRECTNESS_THRESHOLDS, changes_not_delivered: ['count==0'] },
};

export function setup() {
  if (churnPerSecond > 0)
    http.post(`${settings.writerUrl}/churn?perSecond=${churnPerSecond}&eagles=${settings.eagles}`);
}

export function teardown() {
  if (churnPerSecond > 0) http.post(`${settings.writerUrl}/churn/stop`);
}

export function watch() {
  const startDelayMs = ((__VU - 1) / settings.users) * settings.rampSeconds * 1000;

  setTimeout(() => {
    openSocket((socket) => {
      subscribeToBoard(socket, 'board-' + __VU, boardQuery(__VU));
      setTimeout(() => socket.close(), holdMs - startDelayMs);
    });
  }, startDelayMs);
}

export function probe() {
  // Eagle E<n> is in wolf WOLF<n> for every n that is not a multiple of 25.
  const probeNumber = (exec.vu.idInTest % 24) + 1;
  let pendingChange;

  const settlePendingChange = () => {
    if (pendingChange?.resultArrivedAt === undefined || pendingChange.statementMs === undefined) return;

    changeToClientMs.add(
      Math.max(pendingChange.resultArrivedAt - pendingChange.requestedAt - pendingChange.statementMs, 0),
    );
    pendingChange = undefined;
  };

  openSocket((socket) => {
    subscribeToBoard(socket, 'probe-' + probeNumber, wolfBoardQuery(probeNumber), (isFirst) => {
      if (isFirst) {
        setTimeout(() => {
          const probeTimer = setInterval(() => {
            if (socket.closed) return;
            if (pendingChange) changesNotDelivered.add(1);

            const change = { requestedAt: Date.now() };
            pendingChange = change;
            changesSent.add(1);
            http
              .asyncRequest('POST', `${settings.writerUrl}/touch?eagleId=E${probeNumber}`)
              .then((response) => {
                change.statementMs = response.json('statementMs');
                sourceWriteMs.add(change.statementMs);
                settlePendingChange();
              });
          }, probeEverySeconds * 1000);

          setTimeout(
            () => clearInterval(probeTimer),
            holdMs - settings.rampSeconds * 1000 - probeEverySeconds * 1000,
          );
        }, settings.rampSeconds * 1000);
      } else if (pendingChange && pendingChange.resultArrivedAt === undefined) {
        pendingChange.resultArrivedAt = Date.now();
        settlePendingChange();
      }
    });
    setTimeout(() => socket.close(), holdMs);
  });
}
