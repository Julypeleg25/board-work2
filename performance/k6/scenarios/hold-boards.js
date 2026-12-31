// What does it cost to keep many boards open while the data changes?
//
// Each client opens one socket and BOARDS_PER_USER boards, and keeps them open to the end. The writer changes
// CHURN_PER_S eagles a second meanwhile. DISTINCT_BOARDS=1 puts every client on one shared query;
// DISTINCT_BOARDS above 8 times the pods exceeds the read pools and shows the wait for a connection.
// A long DURATION_S makes it the soak: the runner records the service's memory before and after.
//
// Map: stages B5 to B9, and A3.
import http from 'k6/http';
import { setTimeout } from 'k6/timers';
import { boardQuery } from '../lib/boards.js';
import { CORRECTNESS_THRESHOLDS, openSocket, subscribeToBoard } from '../lib/client.js';
import { settings } from '../lib/settings.js';

const churnPerSecond = Number(__ENV.CHURN_PER_S || 0);
const holdMs = (settings.rampSeconds + settings.durationSeconds) * 1000;

export const options = {
  scenarios: {
    clients: {
      executor: 'per-vu-iterations',
      vus: settings.users,
      iterations: 1,
      maxDuration: settings.rampSeconds + settings.durationSeconds + 60 + 's',
    },
  },
  thresholds: CORRECTNESS_THRESHOLDS,
};

export function setup() {
  if (churnPerSecond > 0) {
    const response = http.post(
      `${settings.writerUrl}/churn?perSecond=${churnPerSecond}&eagles=${settings.eagles}`,
    );
    if (response.status !== 200) throw new Error('The writer did not start the churn: ' + response.body);
  }
}

export function teardown() {
  if (churnPerSecond > 0) console.log('churn: ' + http.post(`${settings.writerUrl}/churn/stop`).body);
}

export default function () {
  const startDelayMs = ((__VU - 1) / settings.users) * settings.rampSeconds * 1000;

  setTimeout(() => {
    openSocket((socket) => {
      for (let boardNumber = 0; boardNumber < settings.boardsPerUser; boardNumber++) {
        const boardIndex = __VU * settings.boardsPerUser + boardNumber;
        subscribeToBoard(socket, 'board-' + boardIndex, boardQuery(boardIndex));
      }
      setTimeout(() => socket.close(), holdMs - startDelayMs);
    });
  }, startDelayMs);
}
