import { createActionGroup, createFeature, createReducer, emptyProps, on, props } from '@ngrx/store';
import { EagleView } from './eagle-views.constants';
import type { EagleViewChange, EagleViewData } from '../models/eagle-views';
import {
  cachedEagleViewEntries,
  type CachedEagleView,
  createEagleViewCache,
  editEagleViewCache,
  type EagleViewCache,
} from './eagle-view-cache';
export type { CachedEagleView } from './eagle-view-cache';

export type EagleViewsState = Record<EagleView, EagleViewCache>;

export const initialEagleViewsState: EagleViewsState = {
  ROW: createEagleViewCache(),
  CARD: createEagleViewCache(),
  MAP: createEagleViewCache(),
};

export const EagleViewsActions = createActionGroup({
  source: 'Eagle Views',
  events: {
    'Views Received': props<{ views: EagleViewData[] }>(),
    'Changes Received': props<{ changes: EagleViewChange[] }>(),
    'Views Released': props<{ view: EagleView; eagleIds: string[] }>(),
    'All Marked Stale': emptyProps(),
    'Viewport Changed': props<{
      consumerId: string;
      view: EagleView;
      eagleIds: string[];
      boardId?: string;
    }>(),
    'Viewport Closed': props<{ consumerId: string }>(),
    'Sync Failed': props<{ message: string; at: number }>(),
    'Views Missing': props<{ view: EagleView; eagleIds: string[] }>(),
    'Views Failed': props<{ view: EagleView; eagleIds: string[] }>(),
  },
});

export const eagleViewsFeature = createFeature({
  name: 'eagleViews',
  reducer: createReducer(
    initialEagleViewsState,
    on(EagleViewsActions.viewsReceived, (state, { views }) => {
      return editViews(state, views, ({ version, data }) => ({ version, data, stale: false }));
    }),
    on(EagleViewsActions.changesReceived, (state, { changes }) => {
      return editViews(state, changes, ({ version }, cached) => {
        if (cached === undefined || cached.version === version) {
          return cached;
        }
        return version === null ? undefined : cached.stale ? cached : { ...cached, stale: true };
      });
    }),
    on(EagleViewsActions.viewsReleased, (state, { view, eagleIds }) =>
      replaceView(
        state,
        view,
        editEagleViewCache(state[view], eagleIds, () => undefined),
      ),
    ),
    on(EagleViewsActions.viewsMissing, (state, { view, eagleIds }) =>
      replaceView(
        state,
        view,
        editEagleViewCache(state[view], eagleIds, () => undefined),
      ),
    ),
    on(EagleViewsActions.viewsFailed, (state, { view, eagleIds }) =>
      replaceView(
        state,
        view,
        editEagleViewCache(state[view], eagleIds, (_id, cached) =>
          cached ? { ...cached, stale: true, failed: true } : cached,
        ),
      ),
    ),
    on(EagleViewsActions.allMarkedStale, (state) => {
      let next = state;
      for (const view of Object.values(EagleView)) {
        next = replaceView(
          next,
          view,
          editEagleViewCache(
            state[view],
            Array.from(cachedEagleViewEntries(state[view]), ([id]) => id),
            (_id, cached) => {
              if (!cached) {
                return cached;
              }
              return cached.stale ? cached : { ...cached, stale: true };
            },
          ),
        );
      }
      return next;
    }),
  ),
});

const replaceView = (state: EagleViewsState, view: EagleView, cache: EagleViewCache): EagleViewsState =>
  cache === state[view] ? state : { ...state, [view]: cache };

const editViews = <Value extends { view: EagleView; eagleId: string }>(
  state: EagleViewsState,
  changes: readonly Value[],
  edit: (change: Value, cached: CachedEagleView | undefined) => CachedEagleView | undefined,
): EagleViewsState => {
  let next = state;
  for (const view of Object.values(EagleView)) {
    const updates = new Map(
      changes.filter((change) => change.view === view).map((change) => [change.eagleId, change]),
    );
    next = replaceView(
      next,
      view,
      editEagleViewCache(state[view], updates.keys(), (id, cached) => {
        const change = updates.get(id);
        return change === undefined ? cached : edit(change, cached);
      }),
    );
  }
  return next;
};
