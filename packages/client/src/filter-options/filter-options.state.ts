import { createActionGroup, createFeature, createReducer, createSelector, on, props } from '@ngrx/store';
import type { FilterOptions, FilterOptionsQuery } from '@herd/contract';
import { BoardsActions } from '../state/boards.actions';
import { SavedBoardsActions } from '../state/saved-boards.state';
import type { BoardEntry } from '../state/boards.reducer';
import { selectBoard, selectBoards } from '../state/boards.selectors';
import { createEqualSelector, selectorPerKey } from '../state/memo';

export interface FilterOptionsEntry {
  options?: FilterOptions;
  state: 'LOADING' | 'READY' | 'FAILED';
  reason?: string;
}

export type FilterOptionsState = Record<string, FilterOptionsEntry>;

export const FilterOptionsActions = createActionGroup({
  source: 'Filter Options',
  events: {
    Requested: props<{ selectionKey: string }>(),
    Loaded: props<{ selectionKey: string; options: FilterOptions }>(),
    Failed: props<{ selectionKey: string; reason: string }>(),
    Released: props<{ selectionKey: string }>(),
  },
});

export const filterOptionsFeature = createFeature({
  name: 'filterOptions',
  reducer: createReducer(
    {} as FilterOptionsState,
    on(FilterOptionsActions.requested, (state, { selectionKey }): FilterOptionsState =>
      state[selectionKey]?.options ? state : { ...state, [selectionKey]: { state: 'LOADING' } },
    ),
    on(FilterOptionsActions.loaded, (state, { selectionKey, options }): FilterOptionsState => ({
      ...state,
      [selectionKey]: { options, state: 'READY' },
    })),
    on(FilterOptionsActions.failed, (state, { selectionKey, reason }): FilterOptionsState =>
      state[selectionKey]?.options ? state : { ...state, [selectionKey]: { state: 'FAILED', reason } },
    ),
    on(FilterOptionsActions.released, (state, { selectionKey }) => {
      const { [selectionKey]: _released, ...rest } = state;
      return rest;
    }),
  ),
});

export type FilterOptionsPanelsState = Readonly<Record<string, true>>;

export const FilterOptionsPanelActions = createActionGroup({
  source: 'Filter Options Panel',
  events: {
    Opened: props<{ boardId: string }>(),
    Closed: props<{ boardId: string }>(),
  },
});

const withoutPanel = (state: FilterOptionsPanelsState, { boardId }: { boardId: string }) => {
  if (state[boardId] !== true) {
    return state;
  }
  const { [boardId]: _closed, ...rest } = state;
  return rest;
};

export const filterOptionsPanelsFeature = createFeature({
  name: 'filterOptionsPanels',
  reducer: createReducer(
    {} as FilterOptionsPanelsState,
    on(FilterOptionsPanelActions.opened, (state, { boardId }) =>
      state[boardId] === true ? state : { ...state, [boardId]: true as const },
    ),
    on(
      FilterOptionsPanelActions.closed,
      BoardsActions.boardClosed,
      SavedBoardsActions.boardDeleted,
      withoutPanel,
    ),
  ),
});

export const selectFilterOptions = selectorPerKey((selectionKey: string) =>
  createSelector(
    filterOptionsFeature.selectFilterOptionsState,
    (state): FilterOptionsEntry | undefined => state[selectionKey],
  ),
);

export const selectBoardFilterOptions = selectorPerKey((boardId: string) =>
  createSelector(
    selectBoard(boardId),
    filterOptionsFeature.selectFilterOptionsState,
    (board, state): FilterOptionsEntry | undefined =>
      board ? state[board.filterOptionsQueryKey] : undefined,
  ),
);

export interface FilterOptionsRequest {
  key: string;
  queryKey: string;
  query: FilterOptionsQuery;
}

const sameRequests = (
  previousRequests: readonly FilterOptionsRequest[],
  nextRequests: readonly FilterOptionsRequest[],
) =>
  previousRequests.length === nextRequests.length &&
  previousRequests.every(
    (request, requestIndex) => request.queryKey === nextRequests[requestIndex].queryKey,
  );

export const selectFilterOptionsRequests = createEqualSelector(sameRequests)(
  selectBoards,
  filterOptionsPanelsFeature.selectFilterOptionsPanelsState,
  (boards: Record<string, BoardEntry>, panels: FilterOptionsPanelsState): readonly FilterOptionsRequest[] => {
    const requests = new Map<string, FilterOptionsRequest>();
    for (const [boardId, { query, filterOptionsQueryKey }] of Object.entries(boards)) {
      if (panels[boardId] !== true || requests.has(filterOptionsQueryKey)) {
        continue;
      }
      requests.set(filterOptionsQueryKey, {
        key: filterOptionsQueryKey,
        queryKey: filterOptionsQueryKey,
        query: { herdEnvironment: query.herdEnvironment, selection: query.selection },
      });
    }
    return [...requests.values()];
  },
);
