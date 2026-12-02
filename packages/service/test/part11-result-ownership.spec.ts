import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardResult, emptyBoardResult, stableStringify } from '@herd/contract';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { ClientUpdateQueue } from '../src/graphql/client-update-queue';
import { SharedQueryRegistry } from '../src/registry/shared-query-registry';
import { RetainedResultMemoryTracker } from '../src/registry/retained-result-memory';

afterEach(() => vi.useRealTimers());

describe('Part 11 result ownership', () => {
  it.each([1, 2])(
    'replaces against %i result slots without losing a slow stream or a refused owner',
    async (slots) => {
      vi.useFakeTimers();
      let value = { ...emptyBoardResult(10), total: 1, eagleIds: ['1'] };
      const bytes = Buffer.byteLength(stableStringify(value)) * 2 + 256;
      const policy = { minRefreshMs: 0, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 2, idleTtlMs: 1000 };
      const registry = new SharedQueryRegistry(
        {
          latestRequiredReadVisibility: () => ({
            databaseSourceId: 'L',
            lsn: 1n,
            observedOnStandby: false,
            xmax: 0n,
          }),
        },
        { maxEntries: 10, maxResultBytes: bytes * slots, board: policy, count: policy, options: policy },
        {
          board: async () => ({ value, databaseSourceId: 'L', lsn: 100n, keys: ['fox:1'] }),
          count: async () => ({ value: 1, databaseSourceId: 'L', lsn: 100n, keys: ['fox:2'] }),
          options: vi.fn(),
          onError: () => undefined,
        },
      );
      const stream = new ClientUpdateQueue<BoardResult>(
        () => 'snapshot',
        () => undefined,
        (next) => registry.retainStreamValue(next),
      );
      const close = registry.openBoard(
        {
          query: {
            herdEnvironment: 'LOCAL',
            selection: { foxIds: ['1'] },
            filters: {},
            groupBy: [],
            sort: { field: 'EAGLE_ID', direction: 'ASC' },
            limit: 10,
          },
        },
        (update) => {
          if (update.kind === 'value') stream.queueLatestEvent(update.value);
        },
      );
      await vi.advanceTimersByTimeAsync(0);
      const first = (await stream.next()).value;
      if (slots === 2) {
        const releaseIdle = registry.openCount(
          { query: { herdEnvironment: 'LOCAL', selection: { foxIds: ['2'] }, filters: {} } },
          () => undefined,
        );
        await vi.advanceTimersByTimeAsync(0);
        releaseIdle();
      }
      value = { ...value, eagleIds: ['2'] };
      registry.resetQueryResultsAndTrackedChanges('capacity test');
      await vi.advanceTimersByTimeAsync(0);
      expect(first.eagleIds).toEqual(['1']);
      if (slots === 1) {
        expect(registry.stats().resultRefusals).toBe(1);
        expect(registry.stats().resultBytes).toBe(bytes);
        await stream.return();
        close();
      } else {
        expect(registry.stats().byKind.count.entries).toBe(0);
        expect(registry.stats().resultBytes).toBe(bytes * 2);
        expect((await stream.next()).value).toBe(value);
        expect(registry.stats().resultBytes).toBe(bytes);
        close();
        await stream.return();
      }
      registry.stop();
      expect(registry.stats().resultBytes).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('charges a shared immutable version once and releases it only after its last owner', () => {
    const budget = new RetainedResultMemoryTracker();
    const first = { ids: ['1'] };
    const owners = Array.from({ length: 1000 }, () => budget.retainResultUntilRelease(first, 1024));
    expect(budget.bytes).toBe(1024);
    const next = budget.retainResultUntilRelease({ ids: ['2'] }, 1024);
    owners.slice(0, -1).forEach((release) => release());
    expect(budget.bytes).toBe(2048);
    owners.at(-1)?.();
    owners.at(-1)?.();
    expect(budget.bytes).toBe(1024);
    next();
    expect(budget.bytes).toBe(0);
  });

  it('keeps replaced registry versions charged through slow iterator consumption and disconnect', async () => {
    vi.useFakeTimers();
    let value = { ...emptyBoardResult(10), total: 1, eagleIds: ['1'] };
    const fence = { lineage: 'L', lsn: 1n, observedOnStandby: false, xmax: 0n };
    const policy = { minRefreshMs: 0, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 2, idleTtlMs: 10 };
    const registry = new SharedQueryRegistry(
      { latestRequiredReadVisibility: () => fence } as ChangeJournalReader,
      { maxEntries: 10, board: policy, count: policy, options: policy },
      {
        board: async () => ({ value, databaseSourceId: 'L', lsn: 100n, keys: ['fox:1'] }),
        count: vi.fn(),
        options: vi.fn(),
        onError: (error) => {
          throw error;
        },
      },
    );
    const stream = new ClientUpdateQueue<BoardResult>(
      () => 'snapshot',
      () => undefined,
      (v) => registry.retainStreamValue(v),
    );
    const close = registry.openBoard(
      {
        query: {
          herdEnvironment: 'LOCAL',
          selection: { foxIds: ['1'] },
          filters: {},
          groupBy: [],
          sort: { field: 'EAGLE_ID', direction: 'ASC' },
          limit: 10,
        },
      },
      (update) => {
        if (update.kind === 'value') stream.queueLatestEvent(update.value);
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    const initialBytes = registry.stats().resultBytes;
    const first = (await stream.next()).value;
    value = { ...value, eagleIds: ['2'] };
    registry.resetQueryResultsAndTrackedChanges('test reset');
    await vi.advanceTimersByTimeAsync(0);
    expect(registry.stats().resultBytes).toBe(initialBytes * 2);
    expect((await stream.next()).value).toBe(value);
    expect(first.eagleIds).toEqual(['1']);
    expect(registry.stats().resultBytes).toBe(initialBytes);
    close();
    registry.stop();
    expect(registry.stats().resultBytes).toBe(initialBytes);
    await stream.return();
    expect(registry.stats().resultBytes).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases direct-to-waiter delivery on disconnect and rejects overlapping next calls', async () => {
    const release = vi.fn();
    const stream = new ClientUpdateQueue<number>(
      () => 'value',
      () => undefined,
      () => release,
    );
    const waiting = stream.next();
    await expect(stream.next()).rejects.toThrow('concurrent iterator reads');
    stream.queueLatestEvent(1);
    await expect(waiting).resolves.toEqual({ value: 1, done: false });
    expect(release).not.toHaveBeenCalled();
    await stream.return();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
