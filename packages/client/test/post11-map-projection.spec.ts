import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { createCachedMapDataReader } from '../src/map/cached-map-data';
import {
  EagleViewsActions,
  eagleViewsFeature,
  initialEagleViewsState,
} from '../src/eagle-views/eagle-views.state';
import type { MapViewport } from '../src/map/map-visibility.state';

const view = (eagleId: string, longitude: number | null = 35) => ({
  eagleId,
  view: 'MAP' as const,
  token: 'initial',
  data: { longitude, latitude: longitude === null ? null : 32, huntStatus: 'FULL' },
});
describe('incremental MAP cache projection', () => {
  it('retains points through coalesced stale pushes, then updates coordinates and counts without mutating prior results', () => {
    const ids = Array.from({ length: 60_000 }, (_, id) => String(id));
    const viewport: MapViewport = { eagleIds: ids, total: ids.length, capped: false, capacity: 'available' };
    const project = createCachedMapDataReader();
    const absence = {};
    const initial = eagleViewsFeature.reducer(
      initialEagleViewsState,
      EagleViewsActions.viewsReceived({ views: ids.map((id) => view(id)) }),
    );
    const before = project(viewport, initial.MAP, absence);
    const first = eagleViewsFeature.reducer(
      initial,
      EagleViewsActions.changesReceived({ changes: [{ view: 'MAP', eagleId: '1', token: 'pushed' }] }),
    );
    const second = eagleViewsFeature.reducer(
      first,
      EagleViewsActions.changesReceived({ changes: [{ view: 'MAP', eagleId: '59999', token: 'pushed' }] }),
    );
    const stale = project(viewport, second.MAP, absence);
    expect(stale.features).toBe(before.features);
    expect(stale.coverage).toMatchObject({ current: 59_998, stale: 2 });
    expect(before.coverage).toMatchObject({ current: 60_000, stale: 0 });
    const fetched = eagleViewsFeature.reducer(
      second,
      EagleViewsActions.viewsReceived({
        views: [
          { ...view('1', 36), token: 'pushed' },
          { ...view('59999', null), token: 'pushed' },
        ],
      }),
    );
    const after = project(viewport, fetched.MAP, absence);
    expect(after.features).toHaveLength(59_999);
    expect(after.features[1].longitude).toBe(36);
    expect(after.coverage).toMatchObject({ current: 59_999, stale: 0, locationUnavailable: 1 });
    expect(before.features[1].longitude).toBe(35);
    expect(project(viewport, fetched.MAP, absence)).toBe(after);
  });

  it('rebuilds membership and absence coverage, excludes off-viewport changes and restores stable identical points', () => {
    const project = createCachedMapDataReader();
    const viewport: MapViewport = {
      eagleIds: ['1', '2', '3'],
      total: 5,
      capped: true,
      capacity: 'available',
    };
    const initial = eagleViewsFeature.reducer(
      initialEagleViewsState,
      EagleViewsActions.viewsReceived({ views: [view('1')] }),
    );
    const before = project(viewport, initial.MAP, {});
    expect(before.coverage).toMatchObject({ current: 1, pending: 2, unrequested: 2 });
    const missing = project(viewport, initial.MAP, { 'MAP:2': true });
    expect(missing.coverage).toMatchObject({ current: 1, missing: 1, pending: 1 });
    expect(missing.features).toBe(before.features);
    const moved = project({ ...viewport, eagleIds: ['3', '1'], total: 2 }, initial.MAP, {});
    expect(moved.coverage).toMatchObject({ requested: 2, missing: 0, pending: 1, unrequested: 0 });
    expect(moved.features).toBe(before.features);
    const updated = eagleViewsFeature.reducer(
      initial,
      EagleViewsActions.viewsReceived({ views: [view('other', 39)] }),
    );
    const unchanged = project({ ...viewport, eagleIds: ['1'], total: 1 }, updated.MAP, {});
    expect(unchanged.features).toBe(before.features);
    const removed = project({ ...viewport, eagleIds: [], total: 0 }, updated.MAP, {});
    expect(removed.features).toEqual([]);
    expect(removed.coverage).toMatchObject({ requested: 0, current: 0, pending: 0 });
  });
});
