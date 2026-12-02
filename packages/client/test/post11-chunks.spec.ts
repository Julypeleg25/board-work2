import '@angular/compiler';
import { expect, it, vi } from 'vitest';
import { EagleVersionSubscriptionSync, FetchedViews } from '../src/eagle-views/eagle-version-subscriptions';
import { initialEagleViewsState } from '../src/eagle-views/eagle-views.state';
it('publishes the first batch before slower batches and suppresses them after reset', async () => {
  let finish: (value: FetchedViews) => void = () => undefined;
  const later = new Promise<FetchedViews>((resolve) => {
    finish = resolve;
  });
  const dispatch = vi.fn();
  const fetchEagles = vi.fn(async (_view, ids: readonly string[]) =>
    ids[0] === '0'
      ? { views: [{ eagleId: '0', view: 'MAP' as const, token: 't', data: {} }], failedIds: [] }
      : later,
  );
  const sync = new EagleVersionSubscriptionSync({ fetchEagles, updateVersionSubscriptions: async () => 1 }, dispatch);
  sync.update(
    new Map([['MAP', new Set(Array.from({ length: 401 }, (_, i) => String(i)))]]),
    initialEagleViewsState,
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(fetchEagles).toHaveBeenCalledTimes(3);
  expect(dispatch.mock.calls.some(([action]) => action.views?.[0]?.eagleId === '0')).toBe(true);
  sync.reset();
  const published = dispatch.mock.calls.length;
  finish({ views: [{ eagleId: '200', view: 'MAP', token: 'old', data: {} }], failedIds: [] });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(dispatch).toHaveBeenCalledTimes(published);
  sync.dispose();
});

it('suppresses fetch failures from a previous socket generation', async () => {
  let rejectFetch: (error: Error) => void = () => undefined;
  const fetchEagles = vi.fn(
    () =>
      new Promise<never>((_resolve, reject) => {
        rejectFetch = reject;
      }),
  );
  const dispatch = vi.fn();
  const sync = new EagleVersionSubscriptionSync({ fetchEagles, updateVersionSubscriptions: async () => 0 }, dispatch);
  try {
    sync.update(new Map([['MAP', new Set(['1'])]]), initialEagleViewsState);
    sync.reset();
    rejectFetch(new Error('old socket fetch failed'));
    for (let index = 0; index < 10; index++) await Promise.resolve();
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    sync.dispose();
  }
});
