import '@angular/compiler';
import { describe, expect, it, vi } from 'vitest';
import { EagleVersionSubscriptionSync } from '../src/eagle-views/eagle-version-subscriptions';
import {
  EagleViewsActions,
  eagleViewsFeature,
  initialEagleViewsState,
} from '../src/eagle-views/eagle-views.state';
import { createEagleViewCache, getCachedEagleView } from '../src/eagle-views/eagle-view-cache';

describe('immutable view-cache reconciliation', () => {
  it('reconciles coalesced pushes at 60k without iterating the wanted population', async () => {
    const ids = Array.from({ length: 60_000 }, (_, index) => String(index));
    const wantedIds = new Set(ids);
    const wanted = new Map([['MAP' as const, wantedIds]]);
    const cache = {
      ...initialEagleViewsState,
      MAP: createEagleViewCache(
        Object.fromEntries(ids.map((id) => [id, { token: 't', data: {}, stale: false }])),
      ),
    };
    const iterateWanted = vi.spyOn(wantedIds, Symbol.iterator);
    const fetchEagles = vi.fn(
      (_view: string, _ids: readonly string[]) => new Promise<never>(() => undefined),
    );
    const sync = new EagleVersionSubscriptionSync({ fetchEagles, updateVersionSubscriptions: async () => ids.length }, () => undefined);
    try {
      sync.update(wanted, cache);
      await Promise.resolve();
      iterateWanted.mockClear();
      const first = eagleViewsFeature.reducer(
        cache,
        EagleViewsActions.changesReceived({
          changes: [{ view: 'MAP', eagleId: '1', token: 'new1' }],
        }),
      );
      const second = eagleViewsFeature.reducer(
        first,
        EagleViewsActions.changesReceived({
          changes: [{ view: 'MAP', eagleId: '59999', token: 'new2' }],
        }),
      );
      sync.update(wanted, second);
      expect(iterateWanted).not.toHaveBeenCalled();
      expect(fetchEagles).toHaveBeenCalledTimes(1);
      expect(fetchEagles.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(['1', '59999']));
      expect(fetchEagles.mock.calls[0]?.[1]).toHaveLength(2);
      expect(getCachedEagleView(cache.MAP, '1')).toMatchObject({ token: 't', stale: false });
      expect(getCachedEagleView(second.MAP, '2')).toBe(getCachedEagleView(cache.MAP, '2'));
      expect(second.ROW).toBe(cache.ROW);
    } finally {
      sync.dispose();
    }
  });

  it('refetches an uncached wanted ID after reset even when the cache has no changed entries', () => {
    const fetchEagles = vi.fn(() => new Promise<never>(() => undefined));
    const sync = new EagleVersionSubscriptionSync({ fetchEagles, updateVersionSubscriptions: async () => 0 }, () => undefined);
    const wanted = new Map([['MAP' as const, new Set(['1'])]]);
    try {
      sync.update(wanted, initialEagleViewsState);
      sync.reset();
      const resetCache = eagleViewsFeature.reducer(
        initialEagleViewsState,
        EagleViewsActions.allMarkedStale(),
      );
      sync.update(wanted, resetCache);
      expect(fetchEagles).toHaveBeenCalledTimes(2);
    } finally {
      sync.dispose();
    }
  });

  it('treats prototype names as ordinary cache IDs and preserves the previous cache', () => {
    const state = eagleViewsFeature.reducer(
      initialEagleViewsState,
      EagleViewsActions.viewsReceived({
        views: ['__proto__', 'constructor', 'toString'].map((eagleId) => ({
          view: 'ROW' as const,
          eagleId,
          token: 't',
          data: {},
        })),
      }),
    );
    for (const id of ['__proto__', 'constructor', 'toString']) {
      expect(getCachedEagleView(state.ROW, id)).toMatchObject({ token: 't' });
      expect(getCachedEagleView(initialEagleViewsState.ROW, id)).toBeUndefined();
    }
  });
});
