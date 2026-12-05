// End-to-end check of boards built by the client. Opens boards on the `boardRows` stream, feeds every message to
// both client stores (PGlite and in-memory), lets source writes run, then waits for quiet and compares each store's
// board with the full board statement run directly on the read database. Also reports what the stores cost.
//   BOARDS=40 WRITE_S=90 RATE_FACTOR=5 node loadtest/tools/client-boards/convergence.mjs
// Needs the built service and contract (`dist`), the lab replicator, CATALOG_DIR with load-boards.json, and
// `npm install` in this folder (PGlite).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { boardSpec } from '../../k6/lib/catalog.js';
import { HERD_BOARD_ROWS } from '../../k6/lib/herd-documents.js';
import { MemoryBoardStore } from './memory-store.mjs';
import { PgliteBoardStoreWorker } from './pglite-store.mjs';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const knex = require('knex');
const { normalizeBoardFilters } = require('../../../packages/contract/dist/index.js');
const service = (path) => require(`../../../packages/service/dist/${path}`);
const { boardQueryInputSchema } = service('api/graphql/graphql-input.schemas');
const { BoardQueryRepository } = service('board/query/board-query.repository');
const { fetchPresetSelection } = service('board/query/preset-selection');
const { buildBoardTree } = service('board/query/tree-assembler');
const { MAX_BOARD_ITEMS } = service('board/query/board-query.constants');
const { IncrementalBoardState } = service('board/incremental/incremental-board-state');

const env = (name, fallback) => process.env[name] ?? fallback;
const boards = Number(env('BOARDS', 40));
const writeSeconds = Number(env('WRITE_S', 90));
const rateFactor = Number(env('RATE_FACTOR', 5));
const renderLimit = Number(env('RENDER_LIMIT', 500));
const replicator = env('REPLICATOR_URL', 'http://127.0.0.1:9400');
const wsUrl = env('WS_URL', 'ws://127.0.0.1:8090/graphql');
const readUrl = env('READ_PG_URL', 'postgres://postgres@127.0.0.1:55435/postgres');
const primaryUrl = env('PRIMARY_PG_URL', 'postgres://postgres@127.0.0.1:55434/postgres');
const selectionKeys = ['foxIds', 'owlIds', 'boarIds', 'presetIds', 'wolfIds', 'hawkIds', 'eagleIds', 'elephantIds'];
const pool = JSON.parse(
  readFileSync(`${env('CATALOG_DIR', 'loadtest/lab/catalog')}/load-boards.json`, 'utf8'),
).boards.map((board) => ({
  key: board.key,
  size: board.size,
  selection: Object.fromEntries(
    selectionKeys.filter((key) => board.input[key]?.length).map((key) => [key, board.input[key]]),
  ),
}));

const milliseconds = (start) => Number(process.hrtime.bigint() - start) / 1e6;
const percentile = (values, fraction) =>
  values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(fraction * values.length))] : null;
const summary = (values) => ({
  count: values.length,
  median: +(percentile(values, 0.5) ?? 0).toFixed(2),
  p95: +(percentile(values, 0.95) ?? 0).toFixed(2),
  max: +(values.length ? Math.max(...values) : 0).toFixed(2),
});

// In a worker thread: on this thread PGlite would hold up the socket long enough for the service to drop it.
const pglite = await PgliteBoardStoreWorker.create();
const memory = new MemoryBoardStore(IncrementalBoardState);
const held = new Map(); // board id -> { query, complete, snapshots, changes, error }
const bytes = { snapshot: 0, changes: 0 };
const timings = {
  pglite: { snapshotChunk: [], change: [], changeRead: [] },
  memory: { snapshotChunk: [], change: [], changeRead: [] },
};
let queued = 0;
let mostQueued = 0;
let coalescedReads = 0;
const queuedByBoard = new Map();
let work = Promise.resolve();

/** Messages are applied in arrival order; PGlite runs one statement at a time. */
const applyEvent = async (boardId, event, messageBytes) => {
  const board = held.get(boardId);
  const isSnapshot = event.kind === 'snapshot';
  bytes[isSnapshot ? 'snapshot' : 'changes'] += messageBytes;

  let start = process.hrtime.bigint();
  memory.applyEvent(boardId, event);
  timings.memory[isSnapshot ? 'snapshotChunk' : 'change'].push(milliseconds(start));
  start = process.hrtime.bigint();
  await pglite.applyEvent(boardId, event);
  timings.pglite[isSnapshot ? 'snapshotChunk' : 'change'].push(milliseconds(start));

  if (isSnapshot) {
    board.snapshots += event.reset ? 1 : 0;
    board.complete = event.complete;
    return;
  }
  board.changes += 1;
  // What a client does after a change: build the board again for the part it renders.
  start = process.hrtime.bigint();
  memory.readBoard(boardId, renderLimit);
  timings.memory.changeRead.push(milliseconds(start));
  // PGlite builds the board again only once nothing more waits for it, as a client that renders the latest state
  // would: building it after every message falls behind under a bulk change.
  if (queuedByBoard.get(boardId) > 1) {
    coalescedReads += 1;
    return;
  }
  start = process.hrtime.bigint();
  await pglite.readBoard(boardId, board.query, renderLimit);
  timings.pglite.changeRead.push(milliseconds(start));
};

const socket = new WebSocket(wsUrl, 'graphql-transport-ws', { maxPayload: 256 * 1024 * 1024 });
const send = (message) => socket.send(JSON.stringify(message));
let socketClosed;
socket.on('close', (code, reason) => {
  socketClosed = `socket closed: ${code} ${reason} (largest message ${largestMessageBytes} bytes, last message ${Date.now() - lastMessageAt} ms ago, ${queued} queued, longest event-loop stall ${longestStallMs} ms)`;
  console.error(socketClosed);
});
socket.on('error', (error) => console.error(`socket error: ${error.message}`));
socket.on('open', () =>
  send({ type: 'connection_init', payload: { userId: 'client-boards', station: 'client-boards' } }),
);
let largestMessageBytes = 0;
// The longest the event loop was held up: a client that cannot answer the server's pings in time is disconnected.
let longestStallMs = 0;
let lastTickAt = Date.now();
setInterval(() => {
  longestStallMs = Math.max(longestStallMs, Date.now() - lastTickAt - 100);
  lastTickAt = Date.now();
}, 100).unref();
let lastMessageAt = Date.now();
socket.on('message', (raw) => {
  largestMessageBytes = Math.max(largestMessageBytes, raw.length);
  lastMessageAt = Date.now();
  const message = JSON.parse(raw.toString());
  if (message.type === 'ping') return send({ type: 'pong' });
  if (message.type === 'connection_ack') {
    for (let index = 0; index < boards; index += 1) {
      const spec = boardSpec(pool, index, 0, { seed: 31, grouping: 'mix', sort: 'mix', filters: 'mix', limit: 500 });
      const query = {
        herdEnvironment: 'LOCAL',
        selection: spec.selection,
        filters: spec.filters,
        groupBy: spec.groupBy,
        ...(spec.sort ? { sort: spec.sort } : {}),
      };
      held.set(`b${index}`, { query, complete: false, snapshots: 0, changes: 0 });
      memory.openBoard(`b${index}`, query);
      send({ id: `b${index}`, type: 'subscribe', payload: { query: HERD_BOARD_ROWS, variables: { id: `b${index}`, q: query } } });
    }
    return;
  }
  const board = held.get(message.id);
  if (!board) return;
  if (message.type === 'error' || message.payload?.errors) {
    board.error = JSON.stringify(message.payload).slice(0, 300);
    return;
  }
  if (message.type !== 'next') return;
  queued += 1;
  mostQueued = Math.max(mostQueued, queued);
  queuedByBoard.set(message.id, (queuedByBoard.get(message.id) ?? 0) + 1);
  work = work
    .then(() => applyEvent(message.id, message.payload.data.boardRows, raw.length))
    .catch((error) => (board.error = String(error.stack ?? error).slice(0, 600)))
    .finally(() => {
      queued -= 1;
      queuedByBoard.set(message.id, queuedByBoard.get(message.id) - 1);
    });
});

/** The replicator sometimes resets a connection while it is busy; the call is repeated. */
const post = async (path) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetch(`${replicator}${path}`, { method: 'POST' });
    } catch (error) {
      if (attempt === 5) throw error;
      await delay(500);
    }
  }
};
const rates = async () => (await (await fetch(`${replicator}/status`)).json()).rates;
const scale = async (factor) => {
  for (const [stream, rate] of Object.entries(await rates())) await post(`/rate?stream=${stream}&value=${rate * factor}`);
};
const waitFor = async (isDone, seconds, what) => {
  for (let elapsed = 0; elapsed < seconds; elapsed += 1) {
    if (socketClosed) throw new Error(socketClosed);
    if (await isDone()) return;
    if (elapsed % 15 === 14) {
      const incomplete = [...held].filter(([, board]) => !board.complete && !board.error).map(([boardId]) => boardId);
      console.error(`waiting for ${what}: ${queued} messages queued, incomplete boards: ${incomplete.join(' ') || 'none'}`);
    }
    await delay(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
};

const readDatabase = knex({ client: 'pg', connection: readUrl, pool: { min: 0, max: 2 } });
const primary = knex({ client: 'pg', connection: primaryUrl, pool: { min: 0, max: 1 } });
const repository = new BoardQueryRepository();
/** The ids the full membership statement lists, to name what a board with a wrong total has too many or too few of. */
const expectedMemberIds = (input) =>
  readDatabase.transaction(
    async (transaction) => {
      const parsed = boardQueryInputSchema.parse(input);
      const query = { ...parsed, filters: normalizeBoardFilters(parsed.filters) };
      const members = await repository.fetchBoardMembers(
        query,
        transaction,
        await fetchPresetSelection(query.selection.presetIds, transaction),
      );
      return new Set(members.map((member) => member[0]));
    },
    { isolationLevel: 'repeatable read', readOnly: true },
  );
const expectedResult = (input) =>
  readDatabase.transaction(
    async (transaction) => {
      const parsed = boardQueryInputSchema.parse(input);
      const query = { ...parsed, filters: normalizeBoardFilters(parsed.filters) };
      const rows = await repository.fetchBoardRows(
        query,
        transaction,
        await fetchPresetSelection(query.selection.presetIds, transaction),
      );
      return buildBoardTree({ ...rows, groupBy: query.groupBy, limit: MAX_BOARD_ITEMS });
    },
    { isolationLevel: 'repeatable read', readOnly: true },
  );
const plain = (value) => JSON.parse(JSON.stringify(value));

try {
  const opened = process.hrtime.bigint();
  await waitFor(
    () => held.size === boards && queued === 0 && [...held.values()].every((board) => board.complete || board.error),
    600,
    'the snapshots',
  );
  const snapshotSeconds = +(milliseconds(opened) / 1000).toFixed(1);
  console.log(`opened ${held.size} boards in ${snapshotSeconds} s`);
  const normalRates = await rates();
  try {
    await post('/resume');
    await scale(rateFactor);
    await delay((writeSeconds * 1000) / 2);
    await post('/bulk?pct=5');
    await delay((writeSeconds * 1000) / 2);
  } finally {
    // The replicator is left as it was found, also when a step above failed.
    for (const [stream, rate] of Object.entries(normalRates)) await post(`/rate?stream=${stream}&value=${rate}`);
    await post('/pause');
  }
  await waitFor(
    async () => Number((await primary.raw('SELECT count(*) AS pending FROM board.eagle_sync_queue')).rows[0].pending) === 0,
    300,
    'the sync queue to drain',
  );
  // Long enough for the last change-log poll and the reads it starts, then for the stores to catch up.
  await delay(8000);
  const drainStarted = process.hrtime.bigint();
  // A snapshot may have started again near the end: every board must hold a complete one.
  await waitFor(
    () => queued === 0 && [...held.values()].every((board) => board.complete || board.error),
    600,
    'the stores to apply every message',
  );
  const storeLagSeconds = +(milliseconds(drainStarted) / 1000).toFixed(1);
  await delay(3000);
  await waitFor(() => queued === 0, 600, 'the stores to apply every message');

  const mismatches = { pglite: 0, memory: 0 };
  const fullRead = { pglite: [], memory: [] };
  let members = 0;
  for (const [boardId, board] of held) {
    const expected = board.error ? undefined : plain(await expectedResult(board.query));
    let start = process.hrtime.bigint();
    const inMemory = board.error ? undefined : plain(memory.readBoard(boardId, MAX_BOARD_ITEMS));
    fullRead.memory.push(milliseconds(start));
    start = process.hrtime.bigint();
    const localRows = board.error ? undefined : await pglite.readBoard(boardId, board.query, MAX_BOARD_ITEMS);
    const inPglite = localRows && plain(buildBoardTree({ ...localRows, groupBy: board.query.groupBy, limit: MAX_BOARD_ITEMS }));
    fullRead.pglite.push(milliseconds(start));
    members += expected?.total ?? 0;
    if (expected && inMemory.total !== expected.total) {
      const expectedIds = await expectedMemberIds(board.query);
      const heldIds = memory.boards.get(boardId).memberIds;
      const extra = [...heldIds].filter((id) => !expectedIds.has(id));
      const missing = [...expectedIds].filter((id) => !heldIds.has(id));
      console.log(`MEMBERS ${boardId} ${JSON.stringify({ extra: extra.length, missing: missing.length, extraSample: extra.slice(0, 5), missingSample: missing.slice(0, 5), snapshots: board.snapshots, changes: board.changes })}`);
    }
    for (const [store, result] of [['pglite', inPglite], ['memory', inMemory]]) {
      if (!board.error && isDeepStrictEqual(result, expected)) continue;
      mismatches[store] += 1;
      console.log(
        `MISMATCH ${store} ${boardId} ${JSON.stringify({ groupBy: board.query.groupBy, sort: board.query.sort, selection: Object.keys(board.query.selection), error: board.error, totals: [result?.total, expected?.total], sameRootOrder: isDeepStrictEqual(result?.rootGroupIds, expected?.rootGroupIds), sameUngroupedOrder: isDeepStrictEqual(result?.eagleIds, expected?.eagleIds) })}`,
      );
    }
  }
  console.log(
    JSON.stringify(
      {
        boards: held.size,
        members,
        mismatches,
        snapshots: [...held.values()].reduce((sum, board) => sum + board.snapshots, 0),
        changeMessages: [...held.values()].reduce((sum, board) => sum + board.changes, 0),
        megabytes: { snapshot: +(bytes.snapshot / 1048576).toFixed(1), changes: +(bytes.changes / 1048576).toFixed(1) },
        snapshotSeconds,
        // How far the stores (PGlite, in practice) were behind the stream: the longest queue of unapplied messages,
        // and how long after the last change reached the client they needed to apply what was left.
        mostQueuedMessages: mostQueued,
        storeLagSeconds,
        coalescedPgliteReads: coalescedReads,
        pgliteStore: await pglite.countRows(),
        memoryStoreRows: memory.rows.size,
        milliseconds: {
          pglite: {
            snapshotChunk: summary(timings.pglite.snapshotChunk),
            applyChange: summary(timings.pglite.change),
            readAfterChange: summary(timings.pglite.changeRead),
            readFullBoard: summary(fullRead.pglite),
          },
          memory: {
            snapshotChunk: summary(timings.memory.snapshotChunk),
            applyChange: summary(timings.memory.change),
            readAfterChange: summary(timings.memory.changeRead),
            readFullBoard: summary(fullRead.memory),
          },
        },
      },
      null,
      1,
    ),
  );
  process.exitCode = mismatches.pglite || mismatches.memory ? 1 : 0;
} finally {
  socket.close();
  await readDatabase.destroy();
  await primary.destroy();
  await pglite.close();
}
