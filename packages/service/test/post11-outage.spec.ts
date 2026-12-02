import { afterEach, expect, it, vi } from 'vitest';
import { SharedQuery } from '../src/registry/shared-query';
import { QueryDependencyIndex } from '../src/registry/board-registry';
afterEach(() => vi.useRealTimers());
it('parks 10k queries without outage polling and wakes them on source recovery', async () => {
  vi.useFakeTimers();
  let healthy = false;
  const evaluate = vi.fn(async () => ({ value: 1, lineage: 'L', lsn: 1n, keys: [] }));
  const index = new QueryDependencyIndex();
  const entries = Array.from(
    { length: 10000 },
    (_, i) =>
      new SharedQuery(
        String(i),
        [],
        { minRefreshMs: 1, retryBaseMs: 10, retryMaxMs: 100, maxFailures: 2, idleTtlMs: 100 },
        {
          evaluate,
          isChangeTrackingAvailable: () => healthy,
          identity: String,
          registry: index,
          latestRequiredReadVisibility: () => undefined,
          onClosed: () => undefined,
        },
      ),
  );
  entries.forEach((entry) => entry.subscribe(() => undefined));
  await vi.advanceTimersByTimeAsync(30000);
  expect(evaluate).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  healthy = true;
  entries[0].setChangeTrackingAvailable(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(evaluate).toHaveBeenCalledTimes(1);
  entries.forEach((entry) => entry.close());
});
