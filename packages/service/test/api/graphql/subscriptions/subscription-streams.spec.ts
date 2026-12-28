import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityVersionUpdatesStream } from '../../../../src/api/graphql/subscriptions/entity-version-updates-stream';
import { subscribeToQueryUpdates } from '../../../../src/api/graphql/subscriptions/query-subscription.utils';
import { QueryUpdatesStream } from '../../../../src/api/graphql/subscriptions/query-updates-stream';
import { BOARD_QUERY_KIND } from '../../../../src/board/query/board-query.constants';
import type { BoardCountRow } from '../../../../src/board/query/board-query.types';
import { subscriptionUpdateSentCountMetric } from '../../../../src/common/metrics/metrics';

const getSentUpdateCount = async (kind: string): Promise<number> => {
  const { values } = await subscriptionUpdateSentCountMetric.get();

  return values.find(({ labels }) => labels.kind === kind)?.value ?? 0;
};

const isSettled = async (promise: Promise<unknown>): Promise<boolean> => {
  const pending = Symbol('pending');

  return (await Promise.race([promise, Promise.resolve(pending)])) !== pending;
};

describe('QueryUpdatesStream', () => {
  beforeEach(() => subscriptionUpdateSentCountMetric.reset());

  it('delivers a result that arrived before the client asked for it', async () => {
    const stream = new QueryUpdatesStream<BoardCountRow>(BOARD_QUERY_KIND.COUNT, vi.fn());

    stream.onQueryResult({ total: 1 });

    await expect(stream.next()).resolves.toEqual({ value: { total: 1 }, done: false });
  });

  it('keeps the client waiting until a result arrives', async () => {
    const stream = new QueryUpdatesStream<BoardCountRow>(BOARD_QUERY_KIND.COUNT, vi.fn());

    const nextUpdate = stream.next();
    expect(await isSettled(nextUpdate)).toBe(false);

    stream.onQueryResult({ total: 2 });

    await expect(nextUpdate).resolves.toEqual({ value: { total: 2 }, done: false });
  });

  it('delivers only the latest result to a slow client, and each result once', async () => {
    const stream = new QueryUpdatesStream<BoardCountRow>(BOARD_QUERY_KIND.COUNT, vi.fn());

    stream.onQueryResult({ total: 1 });
    stream.onQueryResult({ total: 2 });
    stream.onQueryResult({ total: 3 });

    await expect(stream.next()).resolves.toEqual({ value: { total: 3 }, done: false });
    expect(await isSettled(stream.next())).toBe(false);
  });

  it('counts every update handed to the client, by kind', async () => {
    const stream = new QueryUpdatesStream<BoardCountRow>(BOARD_QUERY_KIND.COUNT, vi.fn());

    stream.onQueryResult({ total: 1 });
    await stream.next();
    const nextUpdate = stream.next();
    stream.onQueryResult({ total: 2 });
    stream.onQueryResult({ total: 3 });
    await nextUpdate;

    expect(await getSentUpdateCount(BOARD_QUERY_KIND.COUNT)).toBe(2);
  });

  it('ends a waiting client and runs the close callback once when closed', async () => {
    const onClose = vi.fn();
    const stream = new QueryUpdatesStream<BoardCountRow>(BOARD_QUERY_KIND.COUNT, onClose);
    const nextUpdate = stream.next();

    stream.close();
    stream.close();

    await expect(nextUpdate).resolves.toEqual({ value: undefined, done: true });
    await expect(stream.next()).resolves.toEqual({ value: undefined, done: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when the client stops iterating', async () => {
    const onClose = vi.fn();
    const stream = new QueryUpdatesStream<BoardCountRow>(BOARD_QUERY_KIND.COUNT, onClose);
    stream.onQueryResult({ total: 1 });

    for await (const update of stream) {
      expect(update).toEqual({ total: 1 });
      break;
    }

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('subscribeToQueryUpdates', () => {
  it('streams the results of the subscribed query and unsubscribes when the stream closes', async () => {
    const unsubscribe = vi.fn();
    let sendResult: (result: BoardCountRow) => void = () => undefined;
    const stream = subscribeToQueryUpdates<BoardCountRow>(BOARD_QUERY_KIND.COUNT, (listener) => {
      sendResult = listener;

      return unsubscribe;
    });

    sendResult({ total: 5 });

    await expect(stream.next()).resolves.toEqual({ value: { total: 5 }, done: false });
    expect(unsubscribe).not.toHaveBeenCalled();

    await stream.return();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('delivers a result the query already had when the client subscribed', async () => {
    const stream = subscribeToQueryUpdates<BoardCountRow>(BOARD_QUERY_KIND.COUNT, (listener) => {
      listener({ total: 7 });

      return vi.fn();
    });

    await expect(stream.next()).resolves.toEqual({ value: { total: 7 }, done: false });
  });
});

describe('EntityVersionUpdatesStream', () => {
  it('delivers the collected versions as one update when notified', async () => {
    const stream = new EntityVersionUpdatesStream(vi.fn());
    const nextUpdate = stream.next();

    stream.setPendingEntityVersion('101', 'v1');
    stream.setPendingEntityVersion('102', null);
    expect(await isSettled(nextUpdate)).toBe(false);

    stream.notifyPendingVersions();

    await expect(nextUpdate).resolves.toEqual({
      value: [
        { id: '101', version: 'v1' },
        { id: '102', version: null },
      ],
      done: false,
    });
  });

  it('keeps only the latest version of an entity for a slow client', async () => {
    const stream = new EntityVersionUpdatesStream(vi.fn());

    stream.setPendingEntityVersion('101', 'v1');
    stream.notifyPendingVersions();
    stream.setPendingEntityVersion('101', 'v2');
    stream.setPendingEntityVersion('102', 'v1');
    stream.notifyPendingVersions();

    await expect(stream.next()).resolves.toEqual({
      value: [
        { id: '101', version: 'v2' },
        { id: '102', version: 'v1' },
      ],
      done: false,
    });
    expect(await isSettled(stream.next())).toBe(false);
  });

  it('does not deliver versions of entities the client stopped watching', async () => {
    const stream = new EntityVersionUpdatesStream(vi.fn());

    stream.setPendingEntityVersion('101', 'v1');
    stream.setPendingEntityVersion('102', 'v1');
    stream.removePendingEntityVersions(['101']);

    await expect(stream.next()).resolves.toEqual({ value: [{ id: '102', version: 'v1' }], done: false });

    stream.setPendingEntityVersion('103', 'v1');
    stream.removePendingEntityVersions(['103']);

    expect(await isSettled(stream.next())).toBe(false);
  });
});
