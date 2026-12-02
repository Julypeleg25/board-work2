import type { GroupOption } from '../board-options.constants';

/**
 * One folder of the board tree. Ids are relative to the board root, so a result can be shared by every
 * board with the same query; the client prefixes them with its own board id.
 */
export interface BoardGroup {
  /** Path-derived id, stable while the group's key path stays the same. */
  id: string;
  parentId: string;
  depth: number;
  option: GroupOption;
  /** The group value; `null` collects eagles without a value. */
  key: string | null;
  /** Distinct displayed eagles in this group and its descendants (after the board display limit). */
  eagleCount: number;
  /** Distinct matching eagles in this group before the global display limit. */
  fullEagleCount: number;
  /** Child group ids in display order (empty on leaf groups). */
  readonly childIds: readonly string[];
  /** Eagle ids in board sort order (leaf groups only). */
  readonly eagleIds: readonly string[];
}

export interface BoardResult {
  /** Exact number of matching eagles before the display limit. */
  total: number;
  limit: number;
  /** The exact total exceeds the displayed population; the group tree describes only that population. */
  truncated: boolean;
  /** Eagle ids of the root when the board is not grouped, in board sort order. */
  readonly eagleIds: readonly string[];
  /** Root's child group ids in display order. */
  readonly rootGroupIds: readonly string[];
  readonly groups: Readonly<Record<string, BoardGroup>>;
}

export interface BoardSnapshotEvent {
  kind: 'snapshot';
  boardId: string;
  /** The complete result; each event replaces the previous one. */
  result: BoardResult;
}

/**
 * The exact total of a closed (saved) board. Sent once on subscribe and then only when the total changes, so a
 * client shows a badge exactly when `total` differs from the total the user last saw.
 */
export interface BoardCountEvent {
  kind: 'count';
  boardId: string;
  total: number;
}
