import { getCachedEagleView } from '../src/eagle-views/eagle-view-cache';
// NgRx injectables need Angular's JIT compiler outside an Angular build.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import {
  EagleViewsActions,
  eagleViewsFeature,
  FilterOptionsActions,
  filterOptionsFeature,
  filterOptionsKey,
  initialEagleViewsState,
} from '../src';

const views = eagleViewsFeature.reducer;

describe('eagle views cache', () => {
  const loaded = views(
    initialEagleViewsState,
    EagleViewsActions.viewsReceived({
      views: [
        { eagleId: 'e1', view: 'ROW', token: 't1', data: { huntStatus: 'NOT' } },
        { eagleId: 'e2', view: 'ROW', token: 't2', data: { huntStatus: 'FULL' } },
      ],
    }),
  );

  it('marks an entry stale only when the pushed token differs', () => {
    const state = views(
      loaded,
      EagleViewsActions.changesReceived({
        changes: [
          { eagleId: 'e1', view: 'ROW', token: 't1' },
          { eagleId: 'e2', view: 'ROW', token: 't2b' },
        ],
      }),
    );
    expect(getCachedEagleView(state.ROW, 'e1').stale).toBe(false);
    expect(getCachedEagleView(state.ROW, 'e2').stale).toBe(true);
  });

  it('drops an entry whose eagle no longer exists', () => {
    const state = views(
      loaded,
      EagleViewsActions.changesReceived({ changes: [{ eagleId: 'e1', view: 'ROW', token: null }] }),
    );
    expect(getCachedEagleView(state.ROW, 'e1')).toBeUndefined();
  });

  it('returns the same state when nothing relevant changed', () => {
    const state = views(
      loaded,
      EagleViewsActions.changesReceived({ changes: [{ eagleId: 'zz', view: 'CARD', token: 'x' }] }),
    );
    expect(state).toBe(loaded);
  });

  it('keeps an entry stale when its refetch returns an older token than the newest push (NGRX-01)', () => {
    // cached t1 → push t2 → (refetch in flight) → push t3 → the refetch returns t2's content
    let state = views(
      loaded,
      EagleViewsActions.changesReceived({ changes: [{ eagleId: 'e1', view: 'ROW', token: 't2' }] }),
    );
    state = views(
      state,
      EagleViewsActions.changesReceived({ changes: [{ eagleId: 'e1', view: 'ROW', token: 't3' }] }),
    );
    state = views(
      state,
      EagleViewsActions.viewsReceived({ views: [{ eagleId: 'e1', view: 'ROW', token: 't2', data: {} }] }),
    );
    expect(getCachedEagleView(state.ROW, 'e1')).toMatchObject({
      token: 't2',
      stale: true,
      pushedToken: 't3',
    });
    // the next refetch returns t3: settled
    state = views(
      state,
      EagleViewsActions.viewsReceived({ views: [{ eagleId: 'e1', view: 'ROW', token: 't3', data: {} }] }),
    );
    expect(getCachedEagleView(state.ROW, 'e1')).toEqual({ token: 't3', data: {}, stale: false });
  });

  it('does not mark an entry stale again for a push it already knows', () => {
    const once = views(
      loaded,
      EagleViewsActions.changesReceived({ changes: [{ eagleId: 'e1', view: 'ROW', token: 't2' }] }),
    );
    expect(
      views(
        once,
        EagleViewsActions.changesReceived({ changes: [{ eagleId: 'e1', view: 'ROW', token: 't2' }] }),
      ),
    ).toBe(once);
  });
});

describe('filter options cache', () => {
  const reducer = filterOptionsFeature.reducer;
  const key = filterOptionsKey({ herdEnvironment: 'LOCAL', selection: { wolfIds: ['w1'] } });

  it('uses one key per selection and keeps the newest revision', () => {
    expect(filterOptionsKey({ herdEnvironment: 'LOCAL', selection: { wolfIds: ['w1', 'w1'] } })).toBe(key);
    const options = {
      otters: [],
      fangs: ['bite'],
      tangles: [],
      tangleReasons: [],
      wolves: [],
      hawks: [],
      boars: [],
    };
    let state = reducer(
      {},
      FilterOptionsActions.eventReceived({
        selectionKey: key,
        event: { kind: 'options', revision: 2, options },
      }),
    );
    state = reducer(
      state,
      FilterOptionsActions.eventReceived({
        selectionKey: key,
        event: { kind: 'options', revision: 1, options: { ...options, fangs: [] } },
      }),
    );
    expect(state[key]).toMatchObject({ revision: 2, state: 'READY', options });
  });
});
