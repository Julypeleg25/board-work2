import { type BoardResult, ROOT_GROUP_ID } from '@herd/contract';
import { setMapRecordValue } from './map-record.utils';
import type {
  ExplicitAction,
  MapVisibilityState,
  VisibilityChanges,
  VisibilityResolution,
} from './map-visibility.types';

export function eagleFolders(boardId: string, result: BoardResult): Map<string, string[]> {
  const folders = new Map<string, string[]>();
  const add = (eagleId: string, folderId: string) => {
    const list = folders.get(eagleId);
    if (list) {
      list.push(folderId);
    } else {
      folders.set(eagleId, [folderId]);
    }
  };
  for (const eagleId of result.eagleIds) add(eagleId, boardId);
  for (const group of Object.values(result.groups)) {
    for (const eagleId of group.eagleIds) {
      add(eagleId, boardId);
      let current: typeof group | undefined = group;
      while (current) {
        if (current.id !== ROOT_GROUP_ID) {
          add(eagleId, `${boardId}/${current.id}`);
        }
        current = current.parentId === ROOT_GROUP_ID ? undefined : result.groups[current.parentId];
      }
    }
  }
  return folders;
}

function actionForEagle(
  eagleId: string,
  folderIds: readonly string[],
  state: MapVisibilityState,
): ExplicitAction | undefined {
  let best = Object.hasOwn(state.eagleActions, eagleId) ? state.eagleActions[eagleId] : undefined;
  for (const folderId of folderIds) {
    const policy = state.showChildren[folderId];
    const seq = state.folderSeq[folderId];
    if (typeof policy !== 'boolean' || typeof seq !== 'number') {
      continue;
    }
    if (!best || seq > best.seq) {
      best = { show: policy, seq };
    }
  }
  if (state.allAction && (!best || state.allAction.seq > best.seq)) {
    best = state.allAction;
  }
  return best;
}

export function resolveMembershipVisibility(
  folders: ReadonlyMap<string, string[]>,
  state: MapVisibilityState,
): VisibilityResolution {
  const changes: VisibilityChanges = { show: [], hide: [] };
  const actions: Record<string, ExplicitAction> = {};
  for (const [eagleId, paths] of folders) {
    const action = actionForEagle(eagleId, paths, state);
    if (!action) {
      continue;
    }
    const previousAction = Object.hasOwn(state.eagleActions, eagleId)
      ? state.eagleActions[eagleId]
      : undefined;
    if (action.seq > (previousAction?.seq ?? -1)) {
      setMapRecordValue(actions, eagleId, action);
    }
    if (action.show !== (state.shownOnMap[eagleId] === true)) {
      (action.show ? changes.show : changes.hide).push(eagleId);
    }
  }
  return { changes, actions };
}

export function applyVisibility<State extends MapVisibilityState>(
  state: State,
  changes: VisibilityChanges,
): State {
  if (changes.show.length === 0 && changes.hide.length === 0) {
    return state;
  }
  const shownOnMap = { ...state.shownOnMap };
  for (const eagleId of changes.show) {
    setMapRecordValue(shownOnMap, eagleId, true);
  }
  for (const eagleId of changes.hide) {
    setMapRecordValue(shownOnMap, eagleId, false);
  }
  return { ...state, shownOnMap };
}
