import { describe, expect, it } from 'vitest';
import { normalizeFilterOptionsQuery, filterOptionsCacheKey } from '@herd/contract';
import { BatchingStream } from '../src/graphql/batching-stream';
import { buildGraphQLContext } from '../src/api/graphql/graphql-context';

describe('filter options query', () => {
  it('shares one key between boards with the same selection, whatever their order and duplicates', () => {
    const a = filterOptionsCacheKey({
      herdEnvironment: 'LOCAL',
      selection: { wolfIds: ['w2', 'w1'], foxIds: [] },
    });
    const b = filterOptionsCacheKey({ herdEnvironment: 'LOCAL', selection: { wolfIds: ['w1', 'w2', 'w1'] } });
    expect(a).toBe(b);
    expect(normalizeFilterOptionsQuery({ herdEnvironment: 'LOCAL', selection: { wolfIds: ['w2', 'w1'] } })).toEqual({
      herdEnvironment: 'LOCAL',
      selection: { wolfIds: ['w1', 'w2'] },
    });
  });
});

describe('BatchingStream', () => {
  it('delivers all pending changes as one batch, keeping the newest per key', async () => {
    const stream = new BatchingStream<{ id: string; token: string }>(
      (c) => c.id,
      () => undefined,
    );
    stream.queueChangedItems([
      { id: 'e1', token: 'a' },
      { id: 'e2', token: 'b' },
    ]);
    stream.queueChangedItems([{ id: 'e1', token: 'c' }]);
    expect((await stream.next()).value).toEqual([
      { id: 'e2', token: 'b' },
      { id: 'e1', token: 'c' },
    ]);
  });

  it('wakes a waiting consumer and stops after return', async () => {
    let closed = false;
    const stream = new BatchingStream<{ id: string }>(
      (c) => c.id,
      () => (closed = true),
    );
    const pending = stream.next();
    stream.queueChangedItems([{ id: 'e1' }]);
    expect((await pending).value).toEqual([{ id: 'e1' }]);
    await stream.return();
    expect(() => stream.queueChangedItems([{ id: 'e2' }])).toThrow('stream closed');
    expect(closed).toBe(true);
    expect((await stream.next()).done).toBe(true);
  });
});

describe('buildGraphQLContext', () => {
  it('identifies WebSocket operations by their socket and HTTP ones by their request', () => {
    const socket = {};
    expect(buildGraphQLContext({ extra: { socket } })).toEqual({ connection: socket });
    expect(buildGraphQLContext({ req: 'request' })).toEqual({ req: 'request' });
  });
});
