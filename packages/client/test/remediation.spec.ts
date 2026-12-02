import { getCachedEagleView } from '../src/eagle-views/eagle-view-cache';
import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EagleVersionSubscriptionSync,
  EagleViewsActions,
  eagleViewsFeature,
  eagleAbsenceFeature,
  initialEagleViewsState,
  selectorPerKey,
} from '../src';

afterEach(() => vi.useRealTimers());

describe('review remediation', () => {
  it('drops an old socket token obligation before accepting newer fetched content', () => {
    const reduce = eagleViewsFeature.reducer;
    let state = reduce(
      undefined,
      EagleViewsActions.viewsReceived({
        views: [{ eagleId: '101', view: 'ROW', token: 'A', data: {} }],
      }),
    );
    state = reduce(
      state,
      EagleViewsActions.changesReceived({ changes: [{ eagleId: '101', view: 'ROW', token: 'B' }] }),
    );
    state = reduce(state, EagleViewsActions.allMarkedStale());
    state = reduce(
      state,
      EagleViewsActions.viewsReceived({
        views: [{ eagleId: '101', view: 'ROW', token: 'C', data: {} }],
      }),
    );
    expect(getCachedEagleView(state.ROW, '101')).toEqual({ token: 'C', data: {}, stale: false });
  });

  it('retries absent interest after rejection without refetching, and releases absence by ownership', async () => {
    vi.useFakeTimers();
    const fetchEagles = vi.fn(async () => ({ views: [], failedIds: [] }));
    const setInterest = vi.fn().mockRejectedValueOnce(new Error('temporary')).mockResolvedValue(1);
    let absence = eagleAbsenceFeature.reducer(undefined, { type: 'init' });
    const sync = new EagleVersionSubscriptionSync(
      { fetchEagles, updateVersionSubscriptions: setInterest },
      (action) => {
        absence = eagleAbsenceFeature.reducer(absence, action);
      },
      { retryDelayMs: 10 },
    );
    sync.update(new Map([['CARD', new Set(['101'])]]), initialEagleViewsState);
    await vi.advanceTimersByTimeAsync(20);
    expect(setInterest).toHaveBeenCalledTimes(2);
    expect(setInterest.mock.calls[1][0]).toEqual([{ eagleId: '101', view: 'CARD', token: null }]);
    expect(fetchEagles).toHaveBeenCalledTimes(1);
    absence = eagleAbsenceFeature.reducer(absence, EagleViewsActions.viewportClosed({ consumerId: 'map' }));
    expect(absence['CARD:101']).toBe(true);
    sync.update(new Map(), initialEagleViewsState);
    expect(absence['CARD:101']).toBeUndefined();
    sync.dispose();
  });

  it('bounds selector retention while preserving recently used selectors', () => {
    const factory = vi.fn((key: string) => ({ key }));
    const get = selectorPerKey(factory, 2);
    const a = get('a');
    get('b');
    expect(get('a')).toBe(a);
    get('c');
    get('b');
    expect(factory).toHaveBeenCalledTimes(4);
  });
});
