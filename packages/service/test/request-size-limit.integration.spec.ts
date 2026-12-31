import type { ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GRAPHQL_PATH } from '../src/api/graphql/graphql.constants';
import { MAX_REQUEST_SIZE_BYTES } from '../src/config/service-config.constants';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import {
  findFreePort,
  SERVICE_HOST,
  SERVICE_STARTUP_TIMEOUT_MS,
  startService,
  stopService,
} from './helpers/service-process';

const OVERSIZED_REQUEST_BYTES = MAX_REQUEST_SIZE_BYTES + 1;

const db = createTestKnex();
let port: number;
let service: ChildProcess | undefined;

const fetchOversizedHttpRequestStatus = (): Promise<number | undefined> =>
  new Promise((resolve, reject) => {
    const oversizedRequest = request({
      host: SERVICE_HOST,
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
  service = await startService(port);
}, SERVICE_STARTUP_TIMEOUT_MS + 10_000);

afterAll(async () => {
  if (service) await stopService(service);

  await db.destroy();
});

describe('request size limit', () => {
  it('refuses an HTTP request whose declared body is over the limit and continues serving valid requests', async () => {
    expect(await fetchOversizedHttpRequestStatus()).toBe(413);

    const valid = await fetch(`http://${SERVICE_HOST}:${port}${GRAPHQL_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ __typename }' }),
    });

    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({ data: { __typename: 'Query' } });
  });
});
