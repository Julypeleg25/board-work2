import { type ChildProcess, spawn } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GRAPHQL_PATH } from '../src/api/graphql/graphql.constants';
import { MAX_REQUEST_SIZE_BYTES } from '../src/config/service-config.constants';
import { createTestKnex, loadHerdFixture, TEST_DATABASE_URL } from './fixtures/herd-fixture';

const HOST = '127.0.0.1';
const OVERSIZED_REQUEST_BYTES = MAX_REQUEST_SIZE_BYTES + 1;

const db = createTestKnex();
let port: number;
let service: ChildProcess | undefined;

const findFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();

    server.once('error', reject);
    server.listen(0, HOST, () => {
      const address = server.address();

      server.close(() =>
        address && typeof address !== 'string'
          ? resolve(address.port)
          : reject(new Error('missing test port')),
      );
    });
  });

const startService = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(__dirname, '../dist/main.js')], {
      env: {
        ...process.env,
        PORT: String(port),
        HERD_PG_URL: TEST_DATABASE_URL,
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timeout = setTimeout(() => reject(new Error(`service startup timed out: ${output}`)), 20000);
    const failed = () => {
      clearTimeout(timeout);
      reject(new Error(`service exited during startup: ${output}`));
    };
    const read = (chunk: Buffer) => {
      output += chunk.toString();

      if (output.includes('Service is listening')) {
        clearTimeout(timeout);
        child.off('exit', failed);
        resolve();
      }
    };

    service = child;
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.once('exit', failed);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });

const fetchOversizedWebSocketMessageCloseCode = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${HOST}:${port}${GRAPHQL_PATH}`, 'graphql-transport-ws');
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('oversized message was not refused'));
    }, 5000);

    socket.once('open', () => socket.send(' '.repeat(OVERSIZED_REQUEST_BYTES)));
    socket.on('error', () => undefined);
    socket.once('close', (closeCode) => {
      clearTimeout(timer);
      resolve(closeCode);
    });
  });

const fetchOversizedHttpRequestStatus = (): Promise<number | undefined> =>
  new Promise((resolve, reject) => {
    const oversizedRequest = request({
      host: HOST,
      port,
      path: GRAPHQL_PATH,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': OVERSIZED_REQUEST_BYTES },
    });

    oversizedRequest.on('error', reject);
    oversizedRequest.once('response', (response) => {
      resolve(response.statusCode);
      oversizedRequest.destroy();
    });
    oversizedRequest.flushHeaders();
  });

beforeAll(async () => {
  await loadHerdFixture(db);
  port = await findFreePort();
  await startService();
}, 25000);

afterAll(async () => {
  const child = service;

  if (child && child.exitCode === null && child.signalCode === null) {
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.kill();
    });
  }

  await db.destroy();
});

describe('request size limit', () => {
  it('closes the socket with code 1009 for an oversized WebSocket message', async () => {
    expect(await fetchOversizedWebSocketMessageCloseCode()).toBe(1009);
  });

  it('refuses an HTTP request whose declared body is over the limit and continues serving valid requests', async () => {
    expect(await fetchOversizedHttpRequestStatus()).toBe(413);

    const valid = await fetch(`http://${HOST}:${port}${GRAPHQL_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ __typename }' }),
    });

    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({ data: { __typename: 'Query' } });
  });
});
