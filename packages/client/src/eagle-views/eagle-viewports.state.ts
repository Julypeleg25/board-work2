import { createFeature, createReducer, createSelector, on } from '@ngrx/store';
import { EagleView } from './eagle-views.constants';
import { EagleViewsActions } from './eagle-views.state';
import { BoardsActions } from '../state/boards.actions';
import { SavedBoardsActions } from '../state/saved-boards.state';

/** What each consumer (a board list, an open card, the map) currently shows, in one view. */
export interface EagleViewport {
  view: EagleView;
  eagleIds: string[];
  /** Explicit ownership; independent card/map consumers leave this unset. */
  boardId?: string;
}

export type EagleViewportsState = Record<string, EagleViewport>;

export const eagleViewportsFeature = createFeature({
  name: 'eagleViewports',
  reducer: createReducer(
    {} as EagleViewportsState,
    on(EagleViewsActions.viewportChanged, (state, { consumerId, view, eagleIds, boardId }) => {
      const current = state[consumerId];
      if (current?.view === view && current.boardId === boardId && sameIds(current.eagleIds, eagleIds)) {
        return state;
      }
      return { ...state, [consumerId]: { view, eagleIds, ...(boardId === undefined ? {} : { boardId }) } };
    }),
    on(EagleViewsActions.viewportClosed, (state, { consumerId }) => {
      if (!state[consumerId]) {
        return state;
      }
      const { [consumerId]: _closed, ...rest } = state;
      return rest;
    }),
    on(BoardsActions.boardClosed, SavedBoardsActions.boardDeleted, (state, { boardId }) => {
      const owned = Object.keys(state).filter((id) => state[id].boardId === boardId);
      if (!owned.length) {
        return state;
      }
      const next = { ...state };
      for (const id of owned) delete next[id];
      return next;
    }),
  ),
});

export type RequiredEagleViews = ReadonlyMap<EagleView, ReadonlySet<string>>;

/** The union of all viewports: exactly the eagle views this tab must hold and watch. */
export const selectRequiredEagleViews = createSelector(
  eagleViewportsFeature.selectEagleViewportsState,
  (viewports): RequiredEagleViews => {
    const requiredViewsByRenderer = new Map<EagleView, Set<string>>();
    for (const { view, eagleIds } of Object.values(viewports)) {
      let requiredEagleIds = requiredViewsByRenderer.get(view);
      if (!requiredEagleIds) {
        requiredViewsByRenderer.set(view, (requiredEagleIds = new Set()));
      }
      for (const eagleId of eagleIds) requiredEagleIds.add(eagleId);
    }
    return requiredViewsByRenderer;
  },
);

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
