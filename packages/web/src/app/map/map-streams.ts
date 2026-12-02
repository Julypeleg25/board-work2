import type { Action } from '@ngrx/store';
import { Observable, withLatestFrom } from 'rxjs';
import type { BoardEntry } from '@herd/client';
import { eagleFolders, resolveMembershipVisibility } from './map-visibility';
import { MapActions } from './map-visibility.state';
import type { BoardMembership, MapVisibilityState } from './map-visibility.types';

/** Resolve the union on membership changes; arrival order never outranks user-action sequence. */
export function newEagleVisibilityActions(
  boards$: Observable<Readonly<Record<string, BoardEntry>>>,
  visibility$: Observable<MapVisibilityState>,
): Observable<Action> {
  return new Observable<Action>((subscriber) => {
    const members = new Map<string, BoardMembership>();
    const boards = boards$.pipe(withLatestFrom(visibility$)).subscribe(([entries, visibility]) => {
      let changed = false;
      for (const boardId of members.keys()) {
        if (!entries[boardId]?.result) {
          members.delete(boardId);
          changed = true;
        }
      }
      for (const { boardId, result } of Object.values(entries)) {
        if (!result || members.get(boardId)?.result === result) {
          continue;
        }
        members.set(boardId, { result, folders: eagleFolders(boardId, result) });
        changed = true;
      }
      if (!changed) {
        return;
      }
      const union = new Map<string, string[]>();
      for (const member of members.values()) {
        for (const [eagleId, paths] of member.folders) {
          const current = union.get(eagleId);
          if (current) {
            current.push(...paths);
          } else {
            union.set(eagleId, [...paths]);
          }
        }
      }
      const resolution = resolveMembershipVisibility(union, visibility);
      if (
        resolution.changes.show.length ||
        resolution.changes.hide.length ||
        Object.keys(resolution.actions).length
      ) {
        subscriber.next(MapActions.newEaglesResolved(resolution));
      }
    });
    return () => boards.unsubscribe();
  });
}
