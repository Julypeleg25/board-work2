import { createEagleViewCache, getCachedEagleView } from '../src/eagle-views/eagle-view-cache';
import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEVER, of } from 'rxjs';
import { EagleViewData } from '@herd/contract';
import {
  EagleVersionSubscriptionSync,
  EagleViewsState,
  MapFeature,
  EagleViewsActions,
  eagleViewsFeature,
  initialEagleViewsState,
  HerdApi,
  HerdSocket,
  MapActions,
  mapVisibilityFeature,
  initialMapVisibilityState,
  selectMapDataCoverage,
  selectMapFeatures,
} from '../src';

const wanted = () => new Map([['MAP' as const, new Set(['1'])]]);
const row: EagleViewData = { eagleId: '1', view: 'MAP', token: 'old', data: { longitude: 1, latitude: 2 } };
const settle = async () => {
  for (let n = 0; n < 8; n++) await Promise.resolve();
};
afterEach(() => vi.useRealTimers());

describe('Part 7 item recovery', () => {
  it.each([null, 'new'])('does not restore a fetch invalidated by a pushed token %s', async (token) => {
    vi.useFakeTimers();
    let finish!: (value: { views: EagleViewData[]; failedIds: string[] }) => void;
    const fetchEagles = vi.fn(
      () =>
        new Promise<{ views: EagleViewData[]; failedIds: string[] }>((r) => {
          finish = r;
        }),
    );
    const setInterest = vi.fn(async () => 1);
    const dispatch = vi.fn();
    const sync = new EagleVersionSubscriptionSync(
      { fetchEagles, updateVersionSubscriptions: setInterest },
      dispatch,
    );
    sync.update(wanted(), initialEagleViewsState);
    sync.changesReceived([{ eagleId: '1', view: 'MAP', token }]);
    finish({ views: [row], failedIds: [] });
    await settle();
    expect(dispatch).not.toHaveBeenCalledWith(EagleViewsActions.viewsReceived({ views: [row] }));
    expect(setInterest).not.toHaveBeenCalled();
    const current = { ...row, token: 'new' };
    fetchEagles.mockResolvedValueOnce({ views: token === null ? [] : [current], failedIds: [] });
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchEagles).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledWith(
      token === null
        ? EagleViewsActions.viewsMissing({ view: 'MAP', eagleIds: ['1'] })
        : EagleViewsActions.viewsReceived({ views: [current] }),
    );
    sync.dispose();
  });

  it('retries transient fetch failures and settles on current content', async () => {
    vi.useFakeTimers();
    const fetchEagles = vi
      .fn()
      .mockResolvedValueOnce({ views: [], failedIds: ['1'] })
      .mockResolvedValueOnce({ views: [row], failedIds: [] });
    const dispatch = vi.fn();
    const sync = new EagleVersionSubscriptionSync(
      { fetchEagles, updateVersionSubscriptions: async () => 1 },
      dispatch,
      {
        retryDelayMs: 10,
      },
    );
    sync.update(wanted(), initialEagleViewsState);
    await settle();
    await vi.advanceTimersByTimeAsync(10);
    expect(fetchEagles).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledWith(EagleViewsActions.viewsReceived({ views: [row] }));
    sync.dispose();
  });

  it('rejects completion from an earlier viewport lifecycle even after the same ID returns', async () => {
    let finish!: (value: { views: EagleViewData[]; failedIds: string[] }) => void;
    const fetchEagles = vi.fn(
      () =>
        new Promise<{ views: EagleViewData[]; failedIds: string[] }>((r) => {
          finish = r;
        }),
    );
    const dispatch = vi.fn();
    const sync = new EagleVersionSubscriptionSync(
      { fetchEagles, updateVersionSubscriptions: async () => 0 },
      dispatch,
    );
    sync.update(wanted(), initialEagleViewsState);
    sync.update(new Map(), initialEagleViewsState);
    sync.update(wanted(), initialEagleViewsState);
    finish({ views: [row], failedIds: [] });
    await settle();
    expect(fetchEagles).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalledWith(EagleViewsActions.viewsReceived({ views: [row] }));
    sync.dispose();
  });

  it('stops permanent chunk retries while transient failures still recover', async () => {
    vi.useFakeTimers();
    const socket: HerdSocket = {
      reconnected$: NEVER,
      state$: of('connected'),
      dispose: async () => undefined,
      subscribe: () => NEVER,
      execute: async <T>(_query: string, variables: Record<string, unknown>) => {
        const ids = variables['ids'] as string[];
        if (ids[0] === '1') return [{ ...row, data: null }] as T;
        throw new Error('temporarily offline');
      },
    };
    const api = new HerdApi(socket);
    const fetched = await api.fetchEagles('MAP', ['1']);
    expect(fetched).toEqual({ views: [], failedIds: ['1'], permanentFailedIds: ['1'] });
    let cache: EagleViewsState = {
      ...initialEagleViewsState,
      MAP: createEagleViewCache({ '1': { token: 'cached', data: row.data, stale: true } }),
    };
    const fetchEagles = vi.fn(async () => fetched);
    const dispatch = vi.fn((action) => {
      cache = eagleViewsFeature.reducer(cache, action);
    });
    const sync = new EagleVersionSubscriptionSync(
      { fetchEagles, updateVersionSubscriptions: async () => 1 },
      dispatch,
      {
        retryDelayMs: 10,
      },
    );
    sync.update(wanted(), cache);
    await settle();
    sync.update(wanted(), cache);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchEagles).toHaveBeenCalledTimes(1);
    expect(getCachedEagleView(cache.MAP, '1')).toMatchObject({ token: 'cached', stale: true, failed: true });
    expect(dispatch).not.toHaveBeenCalledWith(
      EagleViewsActions.viewsMissing({ view: 'MAP', eagleIds: ['1'] }),
    );
    sync.reset();
    sync.update(wanted(), cache);
    await settle();
    expect(fetchEagles).toHaveBeenCalledTimes(2);
    expect(await api.fetchEagles('MAP', ['2'])).toEqual({ views: [], failedIds: ['2'] });
    sync.dispose();
    api.dispose();
  });
});

describe('Part 7 map data boundary', () => {
  it('deduplicates repeated IDs within a save action and preserves them when hiding all', () => {
    const saved = mapVisibilityFeature.reducer(
      initialMapVisibilityState,
      MapActions.eaglesSaved({ eagleIds: ['1', '1', '2'] }),
    );
    expect(saved.saved).toEqual(['1', '2']);
    expect(mapVisibilityFeature.reducer(saved, MapActions.allHidden()).saved).toEqual(['1', '2']);
    expect(mapVisibilityFeature.reducer(saved, MapActions.eaglesUnsaved({ eagleIds: ['1'] })).saved).toEqual([
      '2',
    ]);
  });

  it('separates stale/missing/pending/unavailable/invalid and unrequested data', () => {
    const cached = (longitude, latitude, stale = false) => ({
      token: 't',
      stale,
      data: { longitude, latitude },
    });
    const views = {
      ready: cached(180, -90),
      stale: cached(1, 2, true),
      unavailable: cached(null, null),
      nan: cached(NaN, 1),
      infinity: cached(1, Infinity),
      range: cached(181, 0),
      failed: { ...cached(1, 2, true), failed: true },
    };
    const eagleIds = [...Object.keys(views), 'missing', 'pending'];
    const viewport = { eagleIds, total: eagleIds.length + 3, capped: true, capacity: 'available' as const };
    expect(
      selectMapDataCoverage.projector(viewport, createEagleViewCache(views), { 'MAP:missing': true }),
    ).toEqual({
      desired: 12,
      requested: 9,
      unrequested: 3,
      current: 1,
      stale: 1,
      missing: 1,
      pending: 1,
      locationUnavailable: 1,
      invalidLocation: 3,
      failed: 1,
    });
    expect(
      selectMapFeatures.projector(viewport, createEagleViewCache(views)).map((f: MapFeature) => f.eagleId),
    ).toEqual(['ready', 'stale', 'failed']);
  });
});
