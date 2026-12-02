import '@angular/compiler';
import { afterEach, expect, it, vi } from 'vitest';
import { EagleVersionSubscriptionSync } from '../src/eagle-views/eagle-version-subscriptions';
import { createEagleViewCache } from '../src/eagle-views/eagle-view-cache';
import { EagleViewsActions, initialEagleViewsState } from '../src/eagle-views/eagle-views.state';
import { HerdGraphQLError } from '../src/transport/herd-socket';

afterEach(() => vi.useRealTimers());

it('honors retryAfter, stops quota retries, permits removals, and resumes on a new socket', async () => {
  vi.useFakeTimers();
  const setInterest = vi.fn(async (add: readonly unknown[], _remove: readonly unknown[]) => {
    if (add.length > 0) throw new HerdGraphQLError('capacity unavailable', ['INTEREST_QUOTA_EXCEEDED'], 2000);
    return 0;
  });
  const dispatch = vi.fn();
  const sync = new EagleVersionSubscriptionSync({ fetchEagles: vi.fn(), updateVersionSubscriptions: setInterest }, dispatch, {
    maxCapacityRetries: 2,
  });
  const cache = {
    ...initialEagleViewsState,
    ROW: createEagleViewCache({
      old: { token: 't', data: {}, stale: false },
      new: { token: 't', data: {}, stale: false },
    }),
  };
  const wanted = new Map([['ROW' as const, new Set(['old'])]]);
  const settle = async () => {
    for (let round = 0; round < 10; round++) await Promise.resolve();
  };
  try {
    sync.update(wanted, cache);
    await settle();
    const afterFirst = setInterest.mock.calls.filter(([add]) => add.length > 0).length;
    expect(afterFirst).toBe(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(setInterest.mock.calls.filter(([add]) => add.length > 0)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(setInterest.mock.calls.filter(([add]) => add.length > 0)).toHaveLength(2);
    expect(dispatch).toHaveBeenCalledWith(EagleViewsActions.allMarkedStale());
    sync.update(new Map([['ROW', new Set(['new'])]]), cache);
    await settle();
    expect(setInterest.mock.calls.some(([add, remove]) => add.length === 0 && remove.length > 0)).toBe(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(setInterest.mock.calls.filter(([add]) => add.length > 0)).toHaveLength(2);
    sync.reset();
    sync.update(wanted, cache);
    await settle();
    expect(setInterest.mock.calls.filter(([add]) => add.length > 0)).toHaveLength(3);
  } finally {
    sync.dispose();
  }
  expect(vi.getTimerCount()).toBe(0);
});
