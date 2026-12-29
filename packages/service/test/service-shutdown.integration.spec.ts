import 'reflect-metadata';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createClient } from 'graphql-ws';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createTestKnex, loadHerdFixture, TEST_DATABASE_URL } from './fixtures/herd-fixture';
import { findFreePort, SERVICE_HOST } from './helpers/service-process';

const SHUTDOWN_TIMEOUT_MS = 10_000;
const BOARD_COUNT_SUBSCRIPTION = `
  subscription BoardCount($boardId: ID!, $query: BoardCountQueryInput!) {
    boardCount(boardId: $boardId, query: $query) {
      total
    }
  }
`;

const db = createTestKnex();

beforeAll(() => loadHerdFixture(db));

afterAll(() => db.destroy());

describe('service shutdown', () => {
  it(
    'finishes while a client still has an open subscription',
    async () => {
      vi.stubEnv('HERD_PG_URL', TEST_DATABASE_URL);

      const { AppModule } = await import(pathToFileURL(join(__dirname, '../dist/app/app.module.js')).href);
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
      const boardCounts = client.iterate({
        query: BOARD_COUNT_SUBSCRIPTION,
        variables: { boardId: 'board', query: { characterType: 'OPERATIONAL', selection: {} } },
      });

      try {
        await expect(boardCounts.next()).resolves.toMatchObject({ done: false });

        await app.close();
      } finally {
        await client.dispose();
      }
    },
    SHUTDOWN_TIMEOUT_MS,
  );
});
