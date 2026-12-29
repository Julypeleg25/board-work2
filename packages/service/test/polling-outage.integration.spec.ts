import 'reflect-metadata';
import { createRequire } from 'node:module';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createClient } from 'graphql-ws';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { TRY_AGAIN_LATER_CLOSE_CODE } from '../src/api/graphql/graphql.constants';
import { createTestKnex, loadHerdFixture, TEST_DATABASE_URL } from './fixtures/herd-fixture';
import { findFreePort, SERVICE_HOST } from './helpers/service-process';

const OUTAGE_TEST_TIMEOUT_MS = 30_000;
const BOARD_COUNT_SUBSCRIPTION = `
  subscription BoardCount($boardId: ID!, $query: BoardCountQueryInput!) {
    boardCount(boardId: $boardId, query: $query) {
      total
    }
  }
`;

const requireFromDist = createRequire(__filename);

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

describe('polling outage', () => {
  it(
    'closes a connected client with the "try again later" code once change polling stays down',
    async () => {
      vi.stubEnv('HERD_PG_URL', TEST_DATABASE_URL);

      const { AppModule } = requireFromDist('../dist/app/app.module.js');
      const { DATABASE_CHANGE_MONITOR_POOL } = requireFromDist('../dist/database/database.tokens.js');
      const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
        logger: false,
      });
      const port = await findFreePort();
      await app.listen(port, SERVICE_HOST);

      const client = createClient({
        url: `ws://${SERVICE_HOST}:${port}/graphql`,
        webSocketImpl: WebSocket,
        retryAttempts: 0,
      });
      const closeCode = new Promise<number>((resolve) => {
        client.on('closed', (closeEvent) => resolve((closeEvent as WebSocket.CloseEvent).code));
      });
      const boardCounts = client.iterate({
        query: BOARD_COUNT_SUBSCRIPTION,
        variables: { boardId: 'board', query: { characterType: 'OPERATIONAL', selection: {} } },
      });

      try {
        await expect(boardCounts.next()).resolves.toMatchObject({ done: false });

        await app.get<Knex>(DATABASE_CHANGE_MONITOR_POOL, { strict: false }).destroy();

        await expect(closeCode).resolves.toBe(TRY_AGAIN_LATER_CLOSE_CODE);
      } finally {
        await client.dispose();
        await app.close();
      }
    },
    OUTAGE_TEST_TIMEOUT_MS,
  );
});
