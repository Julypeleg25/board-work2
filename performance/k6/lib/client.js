// What every scenario does with a socket: open it, subscribe to boards, and count what arrives.
import { Counter, Trend } from 'k6/metrics';
import { clearTimeout, setTimeout } from 'k6/timers';
import { BOARD_SUBSCRIPTION } from './documents.js';
import { GqlSocket } from './graphql-socket.js';
import { settings } from './settings.js';

export const connectMs = new Trend('socket_connect_ms', true);
export const firstResultMs = new Trend('board_first_result_ms', true);
export const firstResultBytes = new Trend('board_first_result_bytes');
export const updateBytes = new Trend('board_update_bytes');
export const boardUpdates = new Counter('board_updates');
export const boardErrors = new Counter('board_errors');
export const firstResultTimeouts = new Counter('board_first_result_timeouts');
export const socketErrors = new Counter('socket_errors');
export const socketsClosedByServer = new Counter('sockets_closed_by_server');

/** Opens a socket and calls `onReady(socket)` after the handshake. */
export function openSocket(onReady) {
  let isClosedByScenario = false;
  const socket = new GqlSocket(
    settings.webSocketUrl,
    {},
    (readySocket) => {
      connectMs.add(readySocket.ackAt - readySocket.openedAt);
      onReady(readySocket);
    },
    {
      onError: () => socketErrors.add(1),
      onClose: () => {
        if (!isClosedByScenario) socketsClosedByServer.add(1);
      },
    },
  );
  const close = socket.close.bind(socket);

  socket.close = () => {
    isClosedByScenario = true;
    close();
  };

  return socket;
}

/**
 * Subscribes to a board. Records the time and the size of the first result, and counts the later ones.
 * `onResult(isFirst, raw)` is called for each result.
 */
export function subscribeToBoard(socket, boardId, query, onResult = () => {}) {
  const subscribedAt = Date.now();
  let hasFirstResult = false;

  const timeoutTimer = setTimeout(() => {
    if (!hasFirstResult && !socket.closed) firstResultTimeouts.add(1);
  }, settings.firstResultTimeoutSeconds * 1000);

  return socket.operate(
    BOARD_SUBSCRIPTION,
    { boardId, query },
    {
      onNext: (raw) => {
        if (raw.includes('"errors":')) {
          boardErrors.add(1);
          return;
        }
        const isFirst = !hasFirstResult;

        if (isFirst) {
          hasFirstResult = true;
          clearTimeout(timeoutTimer);
          firstResultMs.add(Date.now() - subscribedAt);
          firstResultBytes.add(raw.length);
        } else {
          boardUpdates.add(1);
          updateBytes.add(raw.length);
        }
        onResult(isFirst, raw);
      },
      onError: () => boardErrors.add(1),
    },
  );
}

/** Thresholds every scenario has: a run with an error or a board that never arrived is not a result. */
export const CORRECTNESS_THRESHOLDS = {
  board_errors: ['count==0'],
  board_first_result_timeouts: ['count==0'],
  socket_errors: ['count==0'],
};
