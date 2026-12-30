// What happens when every client reconnects at once?
//
// The service closes all sockets when change polling stays down, and a restarted pod loses its clients. Either way
// every client comes back in the same moment and every board is fetched again. Here each client opens its boards,
// and at one shared moment all of them close and open again.
//
//   reconnect_first_result_ms   from the client's close until the first result on its new socket
//
// This measures the storm, not the outage that causes it.
import { Trend } from 'k6/metrics';
import { setTimeout } from 'k6/timers';
import { boardQuery } from '../lib/boards.js';
import { CORRECTNESS_THRESHOLDS, openSocket, subscribeToBoard } from '../lib/client.js';
import { settings } from '../lib/settings.js';

const afterStormSeconds = Number(__ENV.AFTER_STORM_S || 60);
const reconnectFirstResultMs = new Trend('reconnect_first_result_ms', true);

export const options = {
  scenarios: {
    clients: {
      executor: 'per-vu-iterations',
      vus: settings.users,
      iterations: 1,
      maxDuration: settings.rampSeconds + settings.durationSeconds + afterStormSeconds + 60 + 's',
    },
  },
  thresholds: CORRECTNESS_THRESHOLDS,
};

export function setup() {
  return { stormAt: Date.now() + (settings.rampSeconds + settings.durationSeconds) * 1000 };
}

export default function ({ stormAt }) {
  const startDelayMs = ((__VU - 1) / settings.users) * settings.rampSeconds * 1000;
  const subscribeToOwnBoards = (socket, onResult) => {
    for (let boardNumber = 0; boardNumber < settings.boardsPerUser; boardNumber++) {
      const boardIndex = __VU * settings.boardsPerUser + boardNumber;
      subscribeToBoard(socket, 'board-' + boardIndex, boardQuery(boardIndex), onResult);
    }
  };

  setTimeout(() => {
    openSocket((socket) => {
      subscribeToOwnBoards(socket);
      setTimeout(
        () => {
          const closedAt = Date.now();
          socket.close();
          openSocket((newSocket) => {
            let pendingBoards = settings.boardsPerUser;

            subscribeToOwnBoards(newSocket, (isFirst) => {
              if (isFirst && --pendingBoards === 0) reconnectFirstResultMs.add(Date.now() - closedAt);
            });
            setTimeout(() => newSocket.close(), afterStormSeconds * 1000);
          });
        },
        Math.max(stormAt - Date.now(), 0),
      );
    });
  }, startDelayMs);
}
