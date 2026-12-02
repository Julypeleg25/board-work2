import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
const port = 3998;
const maxBytes = 1024;
let service: ChildProcess | undefined;

beforeAll(async () => {
  await loadHerdFixture(db);
  const url = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';
  service = spawn(process.execPath, [join(__dirname, '../dist/main.js')], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      HERD_PG_URL: url,
      HERD_PG_PRIMARY_URL: url,
      HERD_MAX_INBOUND_BYTES: String(maxBytes),
      HERD_REPAIR_ENABLED: 'false',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const child = service;
  await new Promise<void>((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => reject(new Error(`service startup timed out: ${output}`)), 20000);
    const failed = () => {
      clearTimeout(timeout);
      reject(new Error(`service exited during startup: ${output}`));
    };
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(`listening on 127.0.0.1:${port}`)) {
        clearTimeout(timeout);
        child.off('exit', failed);
        resolve();
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.once('exit', failed);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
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

describe('Part 11 raw transport input admission', () => {
  it('rejects an oversized WebSocket message before attempting GraphQL JSON parsing', async () => {
    const code = await new Promise<number>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/graphql`, 'graphql-transport-ws');
      const timer = setTimeout(() => {
        socket.terminate();
        reject(new Error('oversized message was not refused'));
      }, 5000);
      socket.once('open', () => socket.send(' '.repeat(maxBytes + 1)));
      socket.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      socket.once('close', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    expect(code).toBe(1009);
  });

  it('enforces the same raw HTTP limit and continues serving valid requests', async () => {
    const endpoint = `http://127.0.0.1:${port}/graphql`;
    const headers = { 'content-type': 'application/json' };
    const oversized = await fetch(endpoint, { method: 'POST', headers, body: ' '.repeat(maxBytes + 1) });
    expect(oversized.status).toBe(413);
    const valid = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: '{ __typename }' }),
    });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({ data: { __typename: 'Query' } });
  });
});
