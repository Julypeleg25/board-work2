import { createFeature, createReducer, createSelector, on } from '@ngrx/store';
import type { EagleView } from './eagle-views.constants';
import { selectorPerKey } from '../state/memo';
import { EagleViewsActions } from './eagle-views.state';

/** Renderer/Eagle pairs the service reported as missing. */
export type MissingEagleViewsState = Record<string, true>;

const eagleViewKey = (rendererView: EagleView, eagleId: string) => `${rendererView}:${eagleId}`;

export const missingEagleViewsFeature = createFeature({
  name: 'missingEagleViews',
  reducer: createReducer<MissingEagleViewsState>(
    {},
    on(EagleViewsActions.viewsMissing, (missingEagleViews, { view, eagleIds }) => {
      let updatedMissingViews = missingEagleViews;
      for (const eagleId of eagleIds) {
        const viewKey = eagleViewKey(view,eagleId);
        if (missingEagleViews[viewKey]) continue;
        if (updatedMissingViews === missingEagleViews) updatedMissingViews = { ...missingEagleViews };
        updatedMissingViews[viewKey] = true;
      }
      return updatedMissingViews;
    }),
    on(EagleViewsActions.viewsReceived, (missingEagleViews, { views }) => {
      let updatedMissingViews = missingEagleViews;
      for (const { view,eagleId } of views) {
        const viewKey = eagleViewKey(view,eagleId);
        if (!missingEagleViews[viewKey]) continue;
        if (updatedMissingViews === missingEagleViews) updatedMissingViews = { ...missingEagleViews };
        delete updatedMissingViews[viewKey];
      }
      return updatedMissingViews;
    }),
    on(EagleViewsActions.changesReceived, (missingEagleViews, { changes }) => {
      let updatedMissingViews = missingEagleViews;
      for (const { view,eagleId,version } of changes) {
        const viewKey = eagleViewKey(view,eagleId);
        if ((updatedMissingViews[viewKey] === true) === (version === null)) continue;
        if (updatedMissingViews === missingEagleViews) updatedMissingViews = { ...missingEagleViews };
        if (version === null) updatedMissingViews[viewKey] = true;
        else delete updatedMissingViews[viewKey];
      }
      return updatedMissingViews;
    }),
    on(EagleViewsActions.viewsReleased, (missingEagleViews, { view,eagleIds }) => {
      let updatedMissingViews = missingEagleViews;
      for (const eagleId of eagleIds) {
        const viewKey = eagleViewKey(view,eagleId);
        if (!missingEagleViews[viewKey]) continue;
        if (updatedMissingViews === missingEagleViews) updatedMissingViews = { ...missingEagleViews };
        delete updatedMissingViews[viewKey];
      }
      return updatedMissingViews;
    }),
    on(EagleViewsActions.allMarkedStale, () => ({})),
  ),
});

const selectMissingEagleViewByKey = selectorPerKey((viewKey: string) =>
  createSelector(missingEagleViewsFeature.selectMissingEagleViewsState, (missingEagleViews) => missingEagleViews[viewKey] === true),
);

export const selectIsEagleMissing = (rendererView: EagleView, eagleId: string) =>
  selectMissingEagleViewByKey(eagleViewKey(rendererView,eagleId));
