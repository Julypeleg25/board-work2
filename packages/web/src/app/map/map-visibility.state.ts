import {
  createActionGroup,
  createFeature,
  createReducer,
  createSelector,
  emptyProps,
  on,
  props,
} from '@ngrx/store';
import { type BoardResult, ROOT_GROUP_ID } from '@herd/contract';
import {
  selectBoards,
  type BoardEntry,
  eagleViewsFeature,
  createEqualSelector,
  selectorPerKey,
  shallowArrayEqual,
} from '@herd/client';
import { createCachedMapFeaturesReader } from './cached-map-features.utils';
import { applyVisibility } from './map-visibility';
import { setMapRecordValue } from './map-record.utils';
import type {
  EagleIdsSelection,
  EagleVisibilityChange,
  FolderVisibilityChange,
  ResolvedVisibilityChange,
  ExplicitAction,
  MapState,
  VisibilityChanges,
  FolderContents,
} from './map-visibility.types';

/**
 * Map state: the global eye per eagle with sequenced explicit actions (see `map-visibility.ts`), and the map's own
 * saved eagle ids (D14: kept independently of boards; closing a board never drops them).
 */
export const MapActions = createActionGroup({
  source: 'Map',
  events: {
    'Eagles Toggled': props<EagleVisibilityChange>(),
    'Folder Toggled': props<FolderVisibilityChange>(),
    'All Shown': props<EagleIdsSelection>(),
    /** Hiding all is the newest explicit action: it also clears every folder policy and eagle action. */
    'All Hidden': emptyProps(),
    'New Eagles Resolved': props<ResolvedVisibilityChange>(),
    /** The map saves eagles on its own (map save / import); saved eagles are shown. */
    'Eagles Saved': props<EagleIdsSelection>(),
    'Eagles Unsaved': props<EagleIdsSelection>(),
  },
});

export const initialMapVisibilityState: MapState = {
  shownOnMap: {},
  showChildren: {},
  seq: 0,
  eagleActions: {},
  folderSeq: {},
  allAction: null,
  saved: [],
};

export const mapVisibilityFeature = createFeature({
  name: 'mapVisibility',
  reducer: createReducer(
    initialMapVisibilityState,
    on(MapActions.eaglesToggled, (state, { eagleIds, show }) => {
      const seq = state.seq + 1;
      const eagleActions = withEagleActions(state.eagleActions, eagleIds, { show, seq });
      return applyVisibility({ ...state, seq, eagleActions }, changesFor(eagleIds, show));
    }),
    on(MapActions.folderToggled, (state, { eagleIds, folderIds, show }) => {
      const seq = state.seq + 1;
      const showChildren = { ...state.showChildren };
      const folderSeq = { ...state.folderSeq };
      for (const folderId of folderIds) {
        setMapRecordValue(showChildren, folderId, show);
        setMapRecordValue(folderSeq, folderId, seq);
      }
      // Each eagle under the folder gets this eye as its own latest action, so an older policy of another folder it
      // later enters (e.g. on a reopened board) cannot override it.
      const eagleActions = withEagleActions(state.eagleActions, eagleIds, { show, seq });
      return applyVisibility(
        { ...state, seq, showChildren, folderSeq, eagleActions },
        changesFor(eagleIds, show),
      );
    }),
    on(MapActions.allShown, (state, { eagleIds }) => {
      const seq = state.seq + 1;
      const allAction: ExplicitAction = { show: true, seq };
      return applyVisibility({ ...state, seq, allAction }, changesFor(eagleIds, true));
    }),
    on(MapActions.allHidden, (state) => ({
      ...initialMapVisibilityState,
      saved: state.saved,
      seq: state.seq + 1,
      allAction: { show: false, seq: state.seq + 1 },
    })),
    on(MapActions.newEaglesResolved, (state, { changes, actions }) =>
      applyVisibility(
        actions ? { ...state, eagleActions: { ...state.eagleActions, ...actions } } : state,
        changes,
      ),
    ),
    on(MapActions.eaglesSaved, (state, { eagleIds }) => {
      if (eagleIds.length === 0) {
        return state;
      }
      const known = new Set(state.saved);
      const added = eagleIds.filter((id) => {
        if (known.has(id)) {
          return false;
        }
        known.add(id);
        return true;
      });
      // Saving shows the eagles: an explicit action, newer than any folder policy they sit under.
      const seq = state.seq + 1;
      const eagleActions = withEagleActions(state.eagleActions, eagleIds, { show: true, seq });
      const shown = applyVisibility({ ...state, seq, eagleActions }, changesFor(eagleIds, true));
      return added.length ? { ...shown, saved: [...state.saved, ...added] } : shown;
    }),
    on(MapActions.eaglesUnsaved, (state, { eagleIds }) => {
      const removed = new Set(eagleIds);
      return { ...state, saved: state.saved.filter((id) => !removed.has(id)) };
    }),
  ),
});

function withEagleActions(
  current: MapState['eagleActions'],
  eagleIds: readonly string[],
  action: ExplicitAction,
): MapState['eagleActions'] {
  const eagleActions = { ...current };
  for (const eagleId of eagleIds) {
    setMapRecordValue(eagleActions, eagleId, action);
  }
  return eagleActions;
}

function changesFor(eagleIds: readonly string[], show: boolean): VisibilityChanges {
  return show ? { show: [...eagleIds], hide: [] } : { show: [], hide: [...eagleIds] };
}

/** `<boardId>` for a board root, `<boardId>/<groupId>` for a group: the folder ids of the visibility state. */
export function folderIdOf(boardId: string, groupId: string): string {
  return groupId === ROOT_GROUP_ID ? boardId : `${boardId}/${groupId}`;
}

export function folderContents(boardId: string, result: BoardResult, groupId: string): FolderContents {
  const eagleIds = new Set<string>();
  const folderIds = [folderIdOf(boardId, groupId)];
  const seen = new Set([groupId]);
  const visit = (childIds: readonly string[]) => {
    const pending = [...childIds].reverse();
    while (pending.length) {
      const childId = pending.pop();
      if (childId === undefined) {
        break;
      }
      if (seen.has(childId)) {
        continue;
      }
      seen.add(childId);
      const group = result.groups[childId];
      if (!group) {
        continue;
      }
      folderIds.push(folderIdOf(boardId, childId));
      for (const eagleId of group.eagleIds) eagleIds.add(eagleId);
      for (let index = group.childIds.length - 1; index >= 0; index -= 1) pending.push(group.childIds[index]);
    }
  };
  if (groupId === ROOT_GROUP_ID) {
    for (const eagleId of result.eagleIds) eagleIds.add(eagleId);
    visit(result.rootGroupIds);
  } else {
    const group = result.groups[groupId];
    for (const eagleId of group?.eagleIds ?? []) eagleIds.add(eagleId);
    visit(group?.childIds ?? []);
  }
  return { eagleIds: [...eagleIds], folderIds };
}

/**
 * Folder eyes of one board, keyed by group id (`''` for the root): open when an eagle under the folder is shown,
 * or when an empty folder's policy shows its children (folder visibility rules).
 */
export const selectFolderEyes = selectorPerKey((boardId: string) =>
  createSelector(selectBoards, mapVisibilityFeature.selectMapVisibilityState, (boards, visibility) => {
    const eyes: Record<string, boolean> = {};
    const result = boards[boardId]?.result;
    if (!result) {
      return eyes;
    }
    const visit = (groupId: string, childIds: readonly string[], eagleIds: readonly string[]): boolean => {
      let open = eagleIds.some((eagleId) => visibility.shownOnMap[eagleId] === true);
      for (const childId of childIds) {
        const child = result.groups[childId];
        if (child && visit(childId, child.childIds, child.eagleIds)) {
          open = true;
        }
      }
      if (!open && childIds.length === 0 && eagleIds.length === 0) {
        open = visibility.showChildren[folderIdOf(boardId, groupId)] === true;
      }
      eyes[groupId] = open;
      return open;
    };
    visit(ROOT_GROUP_ID, result.rootGroupIds, result.eagleIds);
    return eyes;
  }),
);

/** Every displayed eagle in board traversal order, without a second cap at the map boundary. */
export function displayedEagleIds(result: BoardResult): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (eagleId: string) => {
    if (!seen.has(eagleId)) {
      seen.add(eagleId);
      out.push(eagleId);
    }
  };
  for (const eagleId of result.eagleIds) add(eagleId);
  const visited = new Set<string>();
  const visit = (groupIds: readonly string[]) => {
    const pending = [...groupIds].reverse();
    while (pending.length) {
      const groupId = pending.pop();
      if (groupId === undefined) {
        break;
      }
      if (visited.has(groupId)) {
        continue;
      }
      visited.add(groupId);
      const group = result.groups[groupId];
      if (!group) {
        continue;
      }
      for (const eagleId of group.eagleIds) add(eagleId);
      for (let index = group.childIds.length - 1; index >= 0; index -= 1) pending.push(group.childIds[index]);
    }
  };
  visit(result.rootGroupIds);
  return out;
}

/** The current result of every open board; unchanged unless one of them changes. */
const selectBoardResults = createEqualSelector(shallowArrayEqual)(
  selectBoards,
  (boards: Record<string, BoardEntry>): readonly (BoardResult | undefined)[] =>
    Object.values(boards).map((board) => board.result),
);

/**
 * The map's candidates: every open board's displayed eagles in display order and then the saved ids,
 * de-duplicated. Closing a board removes only what no other board shows and the map did not save.
 */
export const selectMapCandidates = createEqualSelector(shallowArrayEqual)(
  selectBoardResults,
  mapVisibilityFeature.selectSaved,
  (results: readonly (BoardResult | undefined)[], saved: readonly string[]): readonly string[] => {
    const ids = new Set<string>();
    for (const result of results)
      if (result) {
        for (const eagleId of displayedEagleIds(result)) ids.add(eagleId);
      }
    for (const eagleId of saved) ids.add(eagleId);
    return [...ids];
  },
);

/** Eagles on the map: candidates whose eye is open, in candidate order. */
export const selectMapEagleIds = createEqualSelector(shallowArrayEqual)(
  selectMapCandidates,
  mapVisibilityFeature.selectShownOnMap,
  (candidates: readonly string[], shown: Readonly<Record<string, boolean>>): readonly string[] =>
    candidates.filter((eagleId) => shown[eagleId] === true),
);

/** Shared derived cache ownership prevents repeated population scans on version-only updates. */
let readCachedMapFeatures = createCachedMapFeaturesReader();

/** Stable points until displayed content or membership changes; an eagle is drawn once its data is available. */
export const selectMapFeatures = createSelector(
  selectMapEagleIds,
  eagleViewsFeature.selectMAP,
  (mapEagleIds, cachedMapViews) => readCachedMapFeatures(mapEagleIds, cachedMapViews),
);

/** The singleton map consumer releases render memoization when unmounted, including cached document inputs. */
export const releaseCachedMapData = (): void => {
  readCachedMapFeatures = createCachedMapFeaturesReader();
  selectMapFeatures.release();
};
