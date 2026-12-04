// End-to-end convergence check of incremental boards and their deltas. Opens boards on the `boardUpdates` stream,
// keeps each result by applying the deltas, lets source writes run, then waits for quiet and compares every held
// result with the full board statement run directly on the read database.
//   BOARDS=60 WRITE_S=90 RATE_FACTOR=5 node loadtest/tools/board-convergence.mjs
// Needs the built service and contract (`dist`), the lab replicator, and CATALOG_DIR with load-boards.json.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { boardSpec } from '../k6/lib/catalog.js';
import { HERD_BOARD_UPDATES } from '../k6/lib/herd-documents.js';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const knex = require('knex');
const { applyBoardDelta, normalizeBoardFilters } = require('../../packages/contract/dist/index.js');
const service = (path) => require(`../../packages/service/dist/${path}`);
const { boardQueryInputSchema } = service('api/graphql/graphql-input.schemas');
const { BoardQueryRepository } = service('board/query/board-query.repository');
const { fetchPresetSelection } = service('board/query/preset-selection');
const { buildBoardTree } = service('board/query/tree-assembler');
const { MAX_BOARD_ITEMS } = service('board/query/board-query.constants');

const env = (name, fallback) => process.env[name] ?? fallback;
const boards = Number(env('BOARDS', 60));
const writeSeconds = Number(env('WRITE_S', 90));
const rateFactor = Number(env('RATE_FACTOR', 5));
const replicator = env('REPLICATOR_URL', 'http://127.0.0.1:9400');
const wsUrl = env('WS_URL', 'ws://127.0.0.1:8090/graphql');
const readUrl = env('READ_PG_URL', 'postgres://postgres@127.0.0.1:55435/postgres');
const primaryUrl = env('PRIMARY_PG_URL', 'postgres://postgres@127.0.0.1:55434/postgres');
const selectionKeys = [
  'foxIds',
  'owlIds',
  'boarIds',
  'presetIds',
  'wolfIds',
  'hawkIds',
  'eagleIds',
  'elephantIds',
];
const pool = JSON.parse(
  readFileSync(`${env('CATALOG_DIR', 'loadtest/lab/catalog')}/load-boards.json`, 'utf8'),
).boards.map((board) => ({
  key: board.key,
  size: board.size,
  selection: Object.fromEntries(
    selectionKeys.filter((key) => board.input[key]?.length).map((key) => [key, board.input[key]]),
  ),
}));

const held = new Map(); // board id -> { query, version, result, snapshots, deltas, error }
const socket = new WebSocket(wsUrl, 'graphql-transport-ws');
const send = (message) => socket.send(JSON.stringify(message));
socket.on('open', () =>
  send({ type: 'connection_init', payload: { userId: 'convergence', station: 'convergence' } }),
);
socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.type === 'ping') return send({ type: 'pong' });
  if (message.type === 'connection_ack') {
    for (let index = 0; index < boards; index += 1) {
      const spec = boardSpec(pool, index, 0, {
        seed: 31,
        grouping: 'mix',
        sort: 'mix',
        filters: 'mix',
        limit: 500,
      });
      const query = {
        herdEnvironment: 'LOCAL',
        selection: spec.selection,
        filters: spec.filters,
        groupBy: spec.groupBy,
        ...(spec.sort ? { sort: spec.sort } : {}),
      };
      held.set(`b${index}`, { query, snapshots: 0, deltas: 0 });
      send({
        id: `b${index}`,
        type: 'subscribe',
        payload: { query: HERD_BOARD_UPDATES, variables: { id: `b${index}`, q: query } },
      });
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
  const event = message.payload.data.boardUpdates;
  if (event.kind === 'snapshot') {
    board.result = event.result;
    board.snapshots += 1;
  } else if (board.version !== event.baseVersion) {
    board.error = `delta from version ${event.baseVersion}, holding ${board.version}`;
  } else {
    board.result = applyBoardDelta(board.result, event.delta);
    board.deltas += 1;
  }
  board.version = event.version;
});

const post = (path) => fetch(`${replicator}${path}`, { method: 'POST' });
const rates = async () => (await (await fetch(`${replicator}/status`)).json()).rates;
const scale = async (factor) => {
  for (const [stream, rate] of Object.entries(await rates()))
    await post(`/rate?stream=${stream}&value=${rate * factor}`);
};
const waitFor = async (isDone, seconds, what) => {
  for (let elapsed = 0; elapsed < seconds; elapsed += 1) {
    if (await isDone()) return;
    await delay(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
};

const readDatabase = knex({ client: 'pg', connection: readUrl, pool: { min: 0, max: 2 } });
const primary = knex({ client: 'pg', connection: primaryUrl, pool: { min: 0, max: 1 } });
const repository = new BoardQueryRepository();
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

try {
  await waitFor(
    () => held.size === boards && [...held.values()].every((board) => board.result || board.error),
    120,
    'first snapshots',
  );
  console.log(`opened ${held.size} boards`);
  await post('/resume');
  await scale(rateFactor);
  await delay((writeSeconds * 1000) / 2);
  await post('/bulk?pct=5');
  await delay((writeSeconds * 1000) / 2);
  await scale(1 / rateFactor);
  await post('/pause');
  await waitFor(
    async () =>
      Number(
        (await primary.raw('SELECT count(*) AS pending FROM board.eagle_sync_queue')).rows[0].pending,
      ) === 0,
    300,
    'the sync queue to drain',
  );
  // Long enough for the last change-log poll and the fetches it starts.
  await delay(8000);

  let mismatches = 0;
  let snapshots = 0;
  let deltas = 0;
  for (const [boardId, board] of held) {
    snapshots += board.snapshots;
    deltas += board.deltas;
    const expected = board.error ? undefined : await expectedResult(board.query);
    if (
      board.error ||
      !isDeepStrictEqual(JSON.parse(JSON.stringify(board.result)), JSON.parse(JSON.stringify(expected)))
    ) {
      mismatches += 1;
      console.log(
        `MISMATCH ${boardId} ${JSON.stringify({ groupBy: board.query.groupBy, sort: board.query.sort, error: board.error, totals: [board.result?.total, expected?.total] })}`,
      );
    }
  }
  console.log(JSON.stringify({ boards: held.size, mismatches, snapshots, deltas }));
  process.exitCode = mismatches ? 1 : 0;
} finally {
  socket.close();
  await readDatabase.destroy();
  await primary.destroy();
}
