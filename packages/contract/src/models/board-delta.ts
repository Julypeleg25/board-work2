import type { BoardGroup, BoardResult } from './board-result';

/**
 * A change to one ordered id list. `replace` is the complete new list; otherwise `remove` is applied first, then
 * every `insert` in order: `[id, the id it follows in the new list, or null for the start]`. An id that moved is
 * removed and inserted.
 */
export interface BoardListPatch {
  remove?: string[];
  insert?: [id: string, afterId: string | null][];
  replace?: string[];
}

/** Changed fields of a group present before and after. */
export interface BoardGroupPatch {
  eagleCount?: number;
  fullEagleCount?: number;
  childIds?: BoardListPatch;
  eagleIds?: BoardListPatch;
}

/** What turns one complete board result into the next; absent fields did not change. */
export interface BoardDelta {
  total?: number;
  truncated?: boolean;
  eagleIds?: BoardListPatch;
  rootGroupIds?: BoardListPatch;
  removedGroupIds?: string[];
  /** Groups that did not exist before, complete. */
  addedGroups?: BoardGroup[];
  groups?: Record<string, BoardGroupPatch>;
}

/**
 * One message of a board updates stream. The first is a snapshot; each later one is a delta from the version the
 * subscription was sent last, or a snapshot again when a delta would not be smaller. A client holding another
 * version than `baseVersion` must subscribe again.
 */
export type BoardUpdateEvent =
  | { kind: 'snapshot'; boardId: string; version: number; result: BoardResult }
  | { kind: 'delta'; boardId: string; version: number; baseVersion: number; delta: BoardDelta };
