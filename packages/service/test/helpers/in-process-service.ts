import 'reflect-metadata';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createClient, type Client } from 'graphql-ws';
import { vi } from 'vitest';
import WebSocket from 'ws';
import { TEST_DATABASE_URL } from '../fixtures/herd-fixture';
import { SERVICE_HOST } from './service-process';

export interface InProcessService {
  readonly app: NestFastifyApplication;
  readonly client: Client;
  readonly httpUrl: string;
}

const BOARD_COUNT_SUBSCRIPTION = `
  subscription BoardCount($boardId: ID!, $query: BoardCountQueryInput!) {
    boardCount(boardId: $boardId, query: $query) {
      total
    }
  }
`;

export const requireFromDist = createRequire(__filename);

export const startInProcessService = async (): Promise<InProcessService> => {
  vi.stubEnv('HERD_PG_URL', TEST_DATABASE_URL);

  const { AppModule } = requireFromDist('../../dist/app/app.module.js');
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    logger: false,
  });
  await app.listen(0, SERVICE_HOST);
  const { port } = app.getHttpServer().address() as AddressInfo;

  const client = createClient({
    url: `ws://${SERVICE_HOST}:${port}/graphql`,
    webSocketImpl: WebSocket,
    retryAttempts: 0,
  });

  return { app, client, httpUrl: `http://${SERVICE_HOST}:${port}` };
};

export const subscribeToAllEaglesCount = (client: Client) =>
  client.iterate({
    query: BOARD_COUNT_SUBSCRIPTION,
    variables: { boardId: 'board', query: { characterType: 'OPERATIONAL', selection: {} } },
  });
