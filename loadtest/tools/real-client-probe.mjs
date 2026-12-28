// Run beside the host load generator. Uses the actual library to prove handle/view recovery after a fault.
import '@angular/compiler';
import WebSocket from 'ws';
import { BehaviorSubject, Subscription } from 'rxjs';
import { readFile, writeFile } from 'node:fs/promises';
import * as clientModule from '../../packages/client/src/index.ts';

const client = clientModule.default ?? clientModule;
const {
  HerdApi,
  createHerdSocket,
  resilient,
  eagleViewActions,
  eagleViewsFeature,
  initialEagleViewsState,
  getCachedEagleView,
} = client;
const out = process.env.PROBE_REPORT_FILE;
const CHARACTER_TYPE = 'OPERATIONAL';
const result = { status: 'RUNNING', connections: [], reconnects: 0, statuses: [], errors: [] };
const subscriptions = new Subscription();
let socket;
let upstream;
class ProbeWebSocket extends WebSocket {
  constructor(...args) {
    super(...args);
    this.on('upgrade', (response) => {
      upstream = response.headers['x-upstream'];
    });
  }
}
try {
  const injector = process.env.INJECTOR ?? 'http://127.0.0.1:9500';
  const info = await (await fetch(`${injector}/probe`, { signal: AbortSignal.timeout(10_000) })).json();
  if (!info.eagleId) throw new Error('No probe eagle');
  socket = createHerdSocket(process.env.PROBE_WS_URL, {
    webSocketImpl: ProbeWebSocket,
    maxRetryDelayMs: 1000,
    requestTimeoutMs: 15_000,
  });
  const api = new HerdApi(socket, CHARACTER_TYPE);
  subscriptions.add(socket.state$.subscribe((state) => result.connections.push({ at: Date.now(), state })));
  subscriptions.add(
    socket.reconnected$.subscribe(() => {
      result.reconnects += 1;
    }),
  );
  const cache = new BehaviorSubject(initialEagleViewsState);
  const wanted = new BehaviorSubject(new Map([['ROW', new Set([String(info.eagleId)])]]));
  subscriptions.add(
    eagleViewActions(wanted, cache, api, { retryDelayMs: 100 }).subscribe((action) => {
      cache.next(eagleViewsFeature.reducer(cache.value, action));
    }),
  );
  let board;
  const query = {
    characterType: CHARACTER_TYPE,
    selection: { eagleIds: [String(info.eagleId)] },
    filters: {},
    groupBy: ['CLAN'],
    sort: { field: 'EAGLE_ID', direction: 'ASC' },
    limit: 5000,
  };
  subscriptions.add(
    resilient(
      () => api.boardEvents('failure-probe', query),
      (error) => result.errors.push(error),
      { baseDelayMs: 100, maxDelayMs: 1000 },
    ).subscribe((event) => {
      if (event.kind === 'snapshot') board = event;
      else result.statuses.push({ at: Date.now(), state: event.state, reason: event.reason });
    }),
  );
  await until(() => board && getCachedEagleView(cache.value.ROW, String(info.eagleId))?.token, 120_000);
  result.initialEpoch = board.epoch;
  await writeFile(
    process.env.PROBE_READY_FILE,
    JSON.stringify({ at: Date.now(), eagleId: info.eagleId, upstream }),
  );
  await until(async () => {
    try {
      return !!(await readFile(process.env.PROBE_ACTION_FILE, 'utf8'));
    } catch {
      return false;
    }
  }, 180_000);
  await until(() => {
    const view = getCachedEagleView(cache.value.ROW, String(info.eagleId));
    return view && !view.stale && view.token;
  }, 60_000);
  const tokenBeforeWrite = getCachedEagleView(cache.value.ROW, String(info.eagleId)).token;
  const value = `probe-recovery-${Date.now()}`;
  const started = Date.now();
  const response = await fetch(`${injector}/touch?value=${value}`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Recovery write HTTP ${response.status}`);
  await until(
    () =>
      board?.result.total === 1 && Object.values(board.result.groups).some((group) => group.key === value),
    60_000,
  );
  await until(() => {
    const view = getCachedEagleView(cache.value.ROW, String(info.eagleId));
    return view && !view.stale && view.token !== tokenBeforeWrite;
  }, 60_000);
  result.recoveryMs = Date.now() - started;
  result.finalEpoch = board.epoch;
  result.currentRowFetched = true;
  result.uniqueWriteObserved = true;
  if (process.env.FAILURE_CASE === 'pod-restart' && result.reconnects < 1)
    throw new Error('The targeted client did not reconnect');
  result.status = 'VERIFIED';
} catch (error) {
  result.status = 'FAILED';
  result.error = error.message;
  process.exitCode = 1;
} finally {
  subscriptions.unsubscribe();
  await socket?.dispose();
  await writeFile(out, JSON.stringify(result, null, 2));
}

async function until(check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Real-client recovery deadline exceeded');
}
