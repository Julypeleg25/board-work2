import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { SharedQuery } from '../src/registry/shared-query';
import { QueryDependencyIndex } from '../src/registry/board-registry';
import { cancelRequestWhenConnectionCloses } from '../src/api/graphql/request-connection-cancellation';
import { SharedQueryRegistry } from '../src/registry/shared-query-registry';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { emptyFilterOptions } from '@herd/contract';

const policy = { minRefreshMs: 0, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 2, idleTtlMs: 100 };
const fence = { lineage: 'L', lsn: 1n, observedOnStandby: false, xmax: 0n };
afterEach(() => vi.useRealTimers());
describe('Part 5 cancellable shared waits', () => {
  it('distinguishes capacity, timeout and closure while releasing all waiter timers', async () => {
    vi.useFakeTimers();
    const entry = new SharedQuery('wait-errors', [], policy, {
      evaluate: async () => ({ value: 1, databaseSourceId: 'L', lsn: 1n, keys: [] }),
      identity: String,
      registry: new QueryDependencyIndex(),
      latestRequiredReadVisibility: () => fence,
      onClosed: () => undefined,
    });
    const waits = Array.from({ length: 256 }, () => entry.nextValue(10).catch((error) => error.reason));
    await expect(entry.nextValue()).rejects.toMatchObject({ reason: 'query_wait_capacity' });
    await vi.advanceTimersByTimeAsync(10);
    expect(await Promise.all(waits)).toEqual(Array(256).fill('query_wait_timeout'));
    const closing = entry.nextValue().catch((error) => error.reason);
    entry.close();
    expect(await closing).toBe('query_closed');
    await expect(entry.nextValue()).rejects.toMatchObject({ reason: 'query_closed' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels one waiter while another receives the shared read and removes abort listeners', async () => {
    vi.useFakeTimers();
    let complete!: (read: { value: number; lineage: string; lsn: bigint; keys: string[] }) => void;
    const entry = new SharedQuery('test', [], policy, {
      evaluate: () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
      identity: String,
      registry: new QueryDependencyIndex(),
      latestRequiredReadVisibility: () => fence,
      onClosed: () => undefined,
    });
    entry.subscribe(() => undefined);
    const controller = new AbortController();
    const cancelled = entry.nextValue(1000, controller.signal);
    const rejected = expect(cancelled).rejects.toMatchObject({ reason: 'query_wait_aborted' });
    const surviving = entry.nextValue(1000);
    controller.abort();
    await rejected;
    complete({ value: 7, lineage: 'L', lsn: 1n, keys: [] });
    await expect(surviving).resolves.toBe(7);
    entry.close();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('cleans up 90 percent cancelled callers during feed outage without cancelling other callers', async () => {
    vi.useFakeTimers();
    const registry = new SharedQueryRegistry(
      { latestRequiredReadVisibility: () => fence } as ChangeJournalReader,
      { maxEntries: 10, board: policy, count: policy, options: policy },
      {
        board: vi.fn(),
        count: vi.fn(),
        options: vi.fn(),
        isChangeTrackingAvailable: () => false,
        onError: () => undefined,
      },
    );
    const controllers = Array.from({ length: 100 }, () => new AbortController());
    const results = controllers.map((controller) =>
      registry
        .optionsNow({ query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['1'] } } }, controller.signal)
        .then(
          () => 'value',
          (error) => error.reason ?? error.message,
        ),
    );
    controllers.slice(0, 90).forEach((controller) => controller.abort());
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(registry.stats().byKind.options.subscribers).toBe(10);
    await vi.advanceTimersByTimeAsync(10001);
    const settled = await Promise.all(results);
    expect(settled.filter((result) => result === 'query_wait_aborted')).toHaveLength(90);
    expect(settled.filter((result) => result === 'query_wait_timeout')).toHaveLength(10);
    registry.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not create an entry for an already aborted caller', async () => {
    const registry = new SharedQueryRegistry(
      { latestRequiredReadVisibility: () => fence } as ChangeJournalReader,
      { maxEntries: 10, board: policy, count: policy, options: policy },
      {
        board: vi.fn(),
        count: vi.fn(),
        options: async () => ({ value: emptyFilterOptions(), databaseSourceId: 'L', lsn: 1n, keys: [] }),
        onError: () => undefined,
      },
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      registry.optionsNow({ query: { herdEnvironment: 'LOCAL', selection: {} } }, controller.signal),
    ).rejects.toMatchObject({ reason: 'query_wait_aborted' });
    expect(registry.stats().entries).toBe(0);
  });
  it('follows socket close and releases its transport hook after success', () => {
    const connection = new EventEmitter();
    const first = cancelRequestWhenConnectionCloses({ connection });
    connection.emit('close');
    expect(first.signal.aborted).toBe(true);
    first.release();
    const second = cancelRequestWhenConnectionCloses({ connection });
    second.release();
    expect(connection.listenerCount('close')).toBe(0);
    connection.emit('close');
    expect(second.signal.aborted).toBe(false);
  });
});
