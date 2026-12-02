import { afterEach, describe, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { buildSchema } from 'graphql';
import WebSocket from 'ws';
import type { GraphQLSchemaHost } from '@nestjs/graphql';
import type { HttpAdapterHost } from '@nestjs/core';
import {
  MAX_INTEREST_MUTATION_REFS,
  LIMITS,
  selectionInputSchema,
  boardCountQueryInputSchema,
} from '@herd/contract';
import { loadServiceConfig } from '../src/config/service-config';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { RetainedResultMemoryTracker } from '../src/registry/retained-result-memory';
import { GraphqlSocketServer } from '../src/api/graphql/graphql-socket-server';
import { WebSocketOutboundBufferLimits } from '../src/graphql/websocket-outbound-buffer-limits';
import { EagleViewsResolver } from '../src/api/graphql/eagle-views.resolver';
import { EntityVersionSubscriptionRegistry } from '../src/eagles/entities/entity-version-subscriptions';
import { openSockets } from '../src/common/metrics';
import { SelectedItemsStore } from '../src/registry/selected-items-store';

afterEach(() => vi.useRealTimers());

describe('resource-control admission', () => {
  it.each(['a', '\u4e00', '\ud83d\ude00', '\ud800'])(
    'admits the maximum selection through contract, wire and default retention for %j',
    (character) => {
      const ids = Array.from(
        { length: LIMITS.maxIdsPerQuery },
        (_, index) => character.repeat(255).slice(0, 249) + String(index).padStart(6, '0'),
      );
      const selection = selectionInputSchema.parse({ eagleIds: ids });
      const config = loadServiceConfig({ HERD_PG_URL: 'postgres://localhost/test' });
      const wire = JSON.stringify({
        id: 'selection',
        type: 'subscribe',
        payload: {
          query:
            'mutation Define($selection: SelectionInput!) { defineSelection(selection: $selection) { handle ids } }',
          variables: { selection },
        },
      });
      expect(Buffer.byteLength(wire)).toBeLessThan(config.admission.maxInboundBytes);
      const store = new SelectedItemsStore(config.admission.selectionBudgetBytes);
      const socket = {};
      expect(store.define(socket, selection).ids).toBe(10_000);
      expect(store.stats().bytes).toBeLessThan(config.admission.selectionBudgetBytes);
      expect(selectionInputSchema.safeParse({ eagleIds: [...ids, 'overflow'] }).success).toBe(false);
      expect(
        boardCountQueryInputSchema.safeParse({
          herdEnvironment: 'LOCAL',
          selection,
          filters: { wolfFilter: ['extra'] },
        }).success,
      ).toBe(false);
      store.release(socket);
      expect(store.stats().bytes).toBe(0);
    },
  );
  it('rejects unsupported journal page sizes instead of silently truncating them', () => {
    const database = { transaction: vi.fn() };
    for (const pageSize of [0, 1001, 20_000, 1.5, NaN]) {
      expect(() => new ChangeJournalReader(database, { pollMs: 100, pageSize })).toThrow(RangeError);
    }
    const config = loadServiceConfig({ HERD_PG_URL: 'postgres://localhost/test' });
    expect(config.changeJournal.pageSize).toBe(1000);
    expect(() => new ChangeJournalReader(database, config.changeJournal)).not.toThrow();
  });

  it('rejects aggregate interest overflow before registry staging, including duplicates', () => {
    const interest = new EntityVersionSubscriptionRegistry(
      { minGapMs: 1000, maxPerConnection: 60_000 },
      {
        latestRequiredReadVisibility: () => undefined,
        isChangeTrackingAvailable: () => false,
        readEntityVersions: vi.fn(),
      },
    );
    const connection = {};
    interest.connect(connection, () => undefined);
    const resolver = new EagleViewsResolver(
      undefined!,
      interest,
      undefined!,
      loadServiceConfig({ HERD_PG_URL: 'postgres://localhost/test' }),
    );
    const stage = vi.spyOn(interest, 'updateSubscribedEntityIds');
    const add = Array.from({ length: MAX_INTEREST_MUTATION_REFS }, (_, id) => ({ id: String(id) }));
    try {
      expect(() => resolver.setEagleInterest({ connection }, add, ['0'])).toThrow('request size');
      expect(stage).not.toHaveBeenCalled();
      expect(resolver.setEagleInterest({ connection }, add, [])).toEqual({ watched: 5000 });
      expect(resolver.setEagleInterest({ connection }, [{ id: '0' }, { id: '0' }], ['0'])).toEqual({
        watched: 5000,
      });
      expect(
        resolver.setEagleInterest(
          { connection },
          [],
          add.map(({ id }) => id),
        ),
      ).toEqual({ watched: 0 });
      expect(interest.subscriptionEdges).toBe(0);
      expect(interest.subscriptionBytes).toBe(0);
    } finally {
      interest.dispose();
    }
  });

  it('projects replacement capacity while keeping old ownership intact', () => {
    const tracker = new RetainedResultMemoryTracker();
    const first = {};
    const second = {};
    const releaseFirst = tracker.retainResultUntilRelease(first, 100);
    expect(tracker.estimatedBytesAfterReplacement(first, second, 120)).toBe(120);
    expect(tracker.bytes).toBe(100);
    const releaseStream = tracker.retainResultUntilRelease(first, 100);
    expect(tracker.estimatedBytesAfterReplacement(first, second, 120)).toBe(220);
    expect(tracker.estimatedBytesAfterReplacement(first, first, 100)).toBe(100);
    releaseStream();
    const releaseSecond = tracker.retainResultUntilRelease(second, 120);
    releaseFirst();
    expect(tracker.bytes).toBe(120);
    releaseSecond();
    expect(tracker.bytes).toBe(0);
  });
});

it('bounds raw sockets before init, releases them on close and admits a GraphQL handshake again', async () => {
  const http = createServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  const config = loadServiceConfig({ HERD_PG_URL: 'postgres://localhost/test', HERD_MAX_SOCKETS: '1' });
  const transport = new GraphqlSocketServer(
    { schema: buildSchema('type Query { ok: Boolean }') } as GraphQLSchemaHost,
    { httpAdapter: { getHttpServer: () => http } } as unknown as HttpAdapterHost,
    config,
    new WebSocketOutboundBufferLimits(config.admission.maxPodOutboundBytes),
  );
  transport.onApplicationBootstrap();
  const clients: WebSocket[] = [];
  const connect = () => {
    const client = new WebSocket(`ws://127.0.0.1:${address.port}/graphql`, 'graphql-transport-ws');
    clients.push(client);
    return client;
  };
  const before = (await openSockets.get()).values[0]?.value ?? 0;
  try {
    const first = connect();
    await once(first, 'open');
    expect((await openSockets.get()).values[0].value).toBe(before + 1);
    const refused = connect();
    const [error] = await once(refused, 'error');
    expect(String(error)).toContain('503');
    const closed = once(first, 'close');
    first.terminate();
    await closed;
    // Server-side close is delivered independently of the client's close event.
    await vi.waitFor(async () => expect((await openSockets.get()).values[0].value).toBe(before));
    const next = connect();
    await once(next, 'open');
    const acknowledged = once(next, 'message');
    next.send(JSON.stringify({ type: 'connection_init' }));
    const [payload] = await acknowledged;
    expect(JSON.parse(String(payload))).toEqual({ type: 'connection_ack' });
    expect((await openSockets.get()).values[0].value).toBe(before + 1);
  } finally {
    for (const client of clients) client.terminate();
    await transport.beforeApplicationShutdown();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  }
  expect((await openSockets.get()).values[0].value).toBe(before);
});
