import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { TRY_AGAIN_LATER_CLOSE_CODE } from '../src/api/graphql/graphql.constants';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import {
  requireFromDist,
  startInProcessService,
  subscribeToAllEaglesCount,
} from './helpers/in-process-service';

const OUTAGE_TEST_TIMEOUT_MS = 30_000;

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

describe('polling outage', () => {
  it(
    'closes a connected client with the "try again later" code and answers not ready once change polling stays down',
    async () => {
      const { DATABASE_CHANGE_MONITOR_POOL } = requireFromDist('../../dist/database/database.tokens.js');
      const { app, client, httpUrl } = await startInProcessService();
      const closeCode = new Promise<number>((resolve) => {
        client.on('closed', (closeEvent) => resolve((closeEvent as WebSocket.CloseEvent).code));
      });
      const boardCounts = subscribeToAllEaglesCount(client);

      try {
        await expect(boardCounts.next()).resolves.toMatchObject({ done: false });

        await app.get<Knex>(DATABASE_CHANGE_MONITOR_POOL, { strict: false }).destroy();

        await expect(closeCode).resolves.toBe(TRY_AGAIN_LATER_CLOSE_CODE);
        expect((await fetch(`${httpUrl}/readiness`)).status).toBe(503);
      } finally {
        await client.dispose();
        await app.close();
      }
    },
    OUTAGE_TEST_TIMEOUT_MS,
  );
});
