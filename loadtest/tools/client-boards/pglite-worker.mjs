// Runs the PGlite board store in a worker thread. PGlite executes a statement without yielding, and a large batch
// of rows can take seconds; on the thread that owns the WebSocket that delays the answer to the service's pings
// until the service drops the connection. A browser client has the same constraint (PGlite ships a worker mode).
import { parentPort } from 'node:worker_threads';
import { PgliteBoardStore } from './pglite-store.mjs';

const store = await PgliteBoardStore.create();
parentPort.on('message', async ({ id, method, args }) => {
  try {
    parentPort.postMessage({ id, result: await store[method](...args) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.stack ?? error) });
  }
});
parentPort.postMessage({ ready: true });
