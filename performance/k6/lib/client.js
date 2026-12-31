// What every scenario does with a socket: open it, subscribe, and count what arrives.
import { Counter, Trend } from 'k6/metrics';
import { clearTimeout, setTimeout } from 'k6/timers';
import {
  BOARD_COUNT_SUBSCRIPTION,
  BOARD_SUBSCRIPTION,
  EAGLE_SEARCH_SUBSCRIPTION,
  FILTER_OPTIONS_SUBSCRIPTION,
} from './documents.js';
import { GqlSocket } from './graphql-socket.js';
import { settings } from './settings.js';

export const connectMs = new Trend('socket_connect_ms', true);
export const firstResultMs = new Trend('board_first_result_ms', true);
export const firstResultBytes = new Trend('board_first_result_bytes');
export const updateBytes = new Trend('board_update_bytes');
export const boardUpdates = new Counter('board_updates');
export const boardErrors = new Counter('board_errors');
export const firstResultTimeouts = new Counter('board_first_result_timeouts');
export const countFirstResultMs = new Trend('count_first_result_ms', true);
export const countUpdates = new Counter('count_updates');
export const filterOptionsFirstResultMs = new Trend('filter_options_first_result_ms', true);
export const filterOptionsFirstResultBytes = new Trend('filter_options_first_result_bytes');
export const filterOptionsUpdates = new Counter('filter_options_updates');
export const searchFirstResultMs = new Trend('search_first_result_ms', true);
export const searchUpdates = new Counter('search_updates');
export const operationErrors = new Counter('operation_errors');
export const operationFirstResultTimeouts = new Counter('operation_first_result_timeouts');
export const socketErrors = new Counter('socket_errors');
export const socketsClosedByServer = new Counter('sockets_closed_by_server');

const BOARD_MEASUREMENTS = {
  firstResultMs,
  firstResultBytes,
  updates: boardUpdates,
  updateBytes,
  errors: boardErrors,
  firstResultTimeouts,
};
const COUNT_MEASUREMENTS = {
  firstResultMs: countFirstResultMs,
  updates: countUpdates,
  errors: operationErrors,
  firstResultTimeouts: operationFirstResultTimeouts,
};
const FILTER_OPTIONS_MEASUREMENTS = {
  firstResultMs: filterOptionsFirstResultMs,
  firstResultBytes: filterOptionsFirstResultBytes,
  updates: filterOptionsUpdates,
  errors: operationErrors,
  firstResultTimeouts: operationFirstResultTimeouts,
};
const SEARCH_MEASUREMENTS = {
  firstResultMs: searchFirstResultMs,
  updates: searchUpdates,
  errors: operationErrors,
  firstResultTimeouts: operationFirstResultTimeouts,
};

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
 * Subscribes, records the time and the size of the first result, and counts the later ones.
 * `onResult(isFirst, raw)` is called for each result. Returns a function that ends the subscription: a
 * subscription ended before its first result is not counted as one that never arrived.
 */
function subscribe(socket, document, variables, measurements, onResult) {
  const subscribedAt = Date.now();
  let hasFirstResult = false;

  const timeoutTimer = setTimeout(() => {
    if (!hasFirstResult && !socket.closed) measurements.firstResultTimeouts.add(1);
  }, settings.firstResultTimeoutSeconds * 1000);

  const unsubscribe = socket.operate(document, variables, {
    onNext: (raw) => {
      if (raw.includes('"errors":')) {
        measurements.errors.add(1);
        return;
      }
      const isFirst = !hasFirstResult;

      if (isFirst) {
        hasFirstResult = true;
        clearTimeout(timeoutTimer);
        measurements.firstResultMs.add(Date.now() - subscribedAt);
        if (measurements.firstResultBytes) measurements.firstResultBytes.add(raw.length);
      } else {
        measurements.updates.add(1);
        if (measurements.updateBytes) measurements.updateBytes.add(raw.length);
      }
      onResult(isFirst, raw);
    },
    onError: () => measurements.errors.add(1),
  });

  return () => {
    clearTimeout(timeoutTimer);
    unsubscribe();
  };
}

/** An open board: its whole result. */
export function subscribeToBoard(socket, boardId, query, onResult = () => {}) {
  return subscribe(socket, BOARD_SUBSCRIPTION, { boardId, query }, BOARD_MEASUREMENTS, onResult);
}

/** A closed board: only its total. */
export function subscribeToBoardCount(socket, boardId, query, onResult = () => {}) {
  const countQuery = {
    characterType: query.characterType,
    selection: query.selection,
    filters: query.filters,
  };

  return subscribe(
    socket,
    BOARD_COUNT_SUBSCRIPTION,
    { boardId, query: countQuery },
    COUNT_MEASUREMENTS,
    onResult,
  );
}

/** An open filter panel: the options of the board's selection. */
export function subscribeToFilterOptions(socket, query, onResult = () => {}) {
  const optionsQuery = { characterType: query.characterType, selection: query.selection };

  return subscribe(
    socket,
    FILTER_OPTIONS_SUBSCRIPTION,
    { query: optionsQuery },
    FILTER_OPTIONS_MEASUREMENTS,
    onResult,
  );
}

/** The search box: which of the given eagles have a moose code that contains the text. */
export function subscribeToEagleSearch(socket, eagleIds, text, onResult = () => {}) {
  const input = { characterType: settings.characterType, eagleIds, text };

  return subscribe(socket, EAGLE_SEARCH_SUBSCRIPTION, { input }, SEARCH_MEASUREMENTS, onResult);
}

/** Thresholds every scenario has: a run with an error or a result that never arrived is not a measurement. */
export const CORRECTNESS_THRESHOLDS = {
  board_errors: ['count==0'],
  board_first_result_timeouts: ['count==0'],
  operation_errors: ['count==0'],
  operation_first_result_timeouts: ['count==0'],
  socket_errors: ['count==0'],
};
