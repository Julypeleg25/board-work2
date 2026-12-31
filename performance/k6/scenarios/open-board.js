// How long does a board take to open?
//
// Each client opens a socket, subscribes to one board, waits for its first result, closes, and starts again with
// another board. DISTINCT_BOARDS=1 measures the shared path (the result is already held); a large value measures
// the path through the database.
//
// Map: stages A1 to A3, then B6, B7 and B9 of docs/09-latency-stages-and-measurement.md.
import { clearTimeout, setTimeout } from 'k6/timers';
import { boardQuery } from '../lib/boards.js';
import { CORRECTNESS_THRESHOLDS, openSocket, subscribeToBoard } from '../lib/client.js';
import { settings } from '../lib/settings.js';

const thinkMs = Number(__ENV.THINK_MS || 500);

export const options = {
  scenarios: {
    clients: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: settings.rampSeconds + 's', target: settings.users },
        { duration: settings.durationSeconds + 's', target: settings.users },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: CORRECTNESS_THRESHOLDS,
};

export default function () {
  const boardIndex = __VU * 7919 + __ITER;

  openSocket((socket) => {
    // Without a first result the iteration would never end, so it is closed when the wait is over.
    const giveUpTimer = setTimeout(() => socket.close(), settings.firstResultTimeoutSeconds * 1000);

    subscribeToBoard(socket, 'board-' + boardIndex, boardQuery(boardIndex), (isFirst) => {
      if (!isFirst) return;
      clearTimeout(giveUpTimer);
      setTimeout(() => socket.close(), thinkMs);
    });
  });
}
