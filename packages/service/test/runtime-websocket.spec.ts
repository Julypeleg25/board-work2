import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { createClient } from 'graphql-ws';
import WebSocket from 'ws';
import type { GraphQLSchemaHost } from '@nestjs/graphql';
import type { HttpAdapterHost } from '@nestjs/core';
import { GraphqlSocketServer } from '../src/api/graphql/graphql-socket-server';
import { ResultUpdatesStream } from '../src/graphql/result-updates-stream';
import type { EntityVersionUpdatesStream } from '../src/api/graphql/entity-version-updates-stream';
import { EagleViewsResolver } from '../src/api/graphql/eagle-views.resolver';
import type { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import type { EntityVersionSubscriptionRegistry } from '../src/eagles/entities/entity-version-subscriptions';
import type { ConsistentDatabaseReader } from '../src/consistency/consistent-database-reader';
import type { GraphQLContext } from '../src/graphql/graphql-context.types';
import { loadServiceConfig } from '../src/config/service-config';
import { openSockets } from '../src/common/metrics';
import { socketLifecycle } from '../src/graphql/socket-lifecycle';
import type { EntityChange } from '@herd/contract';
import { MAX_ENTITY_VERSION_CHANGES_PER_MESSAGE } from '@herd/contract';

// Match the installed server adapter's native GraphQL module rather than Vite's transformed copy.
const { buildSchema } = createRequire(import.meta.url)('graphql') as typeof import('graphql');

const socketCount = async () => (await openSockets.get()).values[0]?.value ?? 0;

describe('installed graphql-ws v5 transport', () => {
  it('sends bounded token chunks and closes active streams before state owners stop', async () => {
    const http = createServer();
    const schema = buildSchema(
      'scalar JSON\ntype Query { ping: Int }\ntype Subscription { board: JSON count: Int options: Int tokens: [JSON!]! }',
    );
    const fields = schema.getSubscriptionType()!.getFields();
    let active = 0;
    let serializations = 0;
    let tokenStream!: EntityVersionUpdatesStream;
    const disconnect = vi.fn(() => {
      active -= 1;
    });
    const config = loadServiceConfig({
      HERD_PG_URL: 'postgres://unused/lab',
    });
    const resolver = new EagleViewsResolver(
      {} as EagleViewsRepository,
      {
        connect: (_socket: object, stream: EntityVersionUpdatesStream) => {
          active += 1;
          tokenStream = stream;
        },
        disconnect,
      } as unknown as EntityVersionSubscriptionRegistry,
      {} as ConsistentDatabaseReader,
    );
    fields.tokens.subscribe = (_root, _args, context: GraphQLContext) =>
      resolver.entityVersionChanges(context);
    fields.tokens.resolve = (value) => value;
    for (const field of ['board', 'count', 'options']) {
      fields[field].subscribe = () => {
        active += 1;
        const stream = new ResultUpdatesStream<unknown>(
          () => 'value',
          () => {
            active -= 1;
          },
        );
        stream.queueLatestEvent(
          field === 'board'
            ? {
                toJSON: () => {
                  serializations += 1;
                  return { total: 10000 };
                },
              }
            : 1,
        );
        return stream;
      };
      fields[field].resolve = (value) => value;
    }
    const transport = new GraphqlSocketServer(
      { schema } as GraphQLSchemaHost,
      { httpAdapter: { getHttpServer: () => http } } as unknown as HttpAdapterHost,
      config,
    );
    const before = await socketCount();
    const closed = vi.fn();
    const detach = socketLifecycle.onClose(closed);
    transport.onApplicationBootstrap();
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('missing address');
    const client = createClient({
      url: `ws://127.0.0.1:${address.port}/graphql`,
      webSocketImpl: WebSocket,
      retryAttempts: 0,
    });
    const received: Record<string, unknown[]> = { board: [], count: [], options: [], tokens: [] };
    try {
      for (const name of Object.keys(received)) {
        client.subscribe(
          { query: `subscription { ${name} }` },
          {
            next: (result) => received[name].push(result.data?.[name]),
            error: () => undefined,
            complete: () => undefined,
          },
        );
      }
      await vi.waitFor(() => expect(active).toBe(4));
      const changes: EntityChange[] = Array.from(
        { length: MAX_ENTITY_VERSION_CHANGES_PER_MESSAGE + 1 },
        (_, index) => ({
          id: `entity-${index}`,
          version: 'v'.repeat(64),
        }),
      );
      tokenStream.push(changes);
      await vi.waitFor(() => expect(received.tokens.flat()).toEqual(changes));
      expect(received.tokens.map((chunk) => (chunk as EntityChange[]).length)).toEqual([
        MAX_ENTITY_VERSION_CHANGES_PER_MESSAGE,
        1,
      ]);
      expect(serializations).toBe(1);
      const stopping = transport.beforeApplicationShutdown();
      expect(transport.beforeApplicationShutdown()).toBe(stopping);
      await stopping;
      expect(active).toBe(0);
      expect(disconnect).toHaveBeenCalledOnce();
      expect(closed).toHaveBeenCalledOnce();
      expect(await socketCount()).toBe(before);
    } finally {
      await client.dispose();
      await transport.beforeApplicationShutdown();
      detach();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    }
  });

  it('reclaims a socket admission slot even when the peer is rejected before connection init', async () => {
    const http = createServer();
    const schema = buildSchema('type Query { ping: Int }');
    const config = loadServiceConfig({ HERD_PG_URL: 'postgres://unused/lab', HERD_MAX_SOCKETS: '1' });
    const transport = new GraphqlSocketServer(
      { schema } as GraphQLSchemaHost,
      { httpAdapter: { getHttpServer: () => http } } as unknown as HttpAdapterHost,
      config,
    );
    const before = await socketCount();
    transport.onApplicationBootstrap();
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('missing address');
    try {
      const invalid = new WebSocket(`ws://127.0.0.1:${address.port}/graphql`);
      const [code] = await once(invalid, 'close');
      expect(code).toBe(4406);
      await vi.waitFor(async () => expect(await socketCount()).toBe(before));
      const valid = new WebSocket(`ws://127.0.0.1:${address.port}/graphql`, 'graphql-transport-ws');
      await once(valid, 'open');
      const closed = once(valid, 'close');
      valid.close();
      await closed;
    } finally {
      await transport.beforeApplicationShutdown();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    }
  });
});
