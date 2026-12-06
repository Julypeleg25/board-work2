import type { GroupOption } from '../board-options.constants';

export interface BoardGroup {
  id: string;
  parentId: string;
  depth: number;
  option: GroupOption;
  key: string | null;
  eagleCount: number;
  fullEagleCount: number;
  readonly childIds: readonly string[];
  readonly eagleIds: readonly string[];
}

export interface BoardResult {
  total: number;
  limit: number;
  truncated: boolean;
  readonly eagleIds: readonly string[];
  readonly rootGroupIds: readonly string[];
  readonly groups: Readonly<Record<string, BoardGroup>>;
}

export interface BoardResultEvent {
  kind: 'snapshot';
  boardId: string;
  result: BoardResult;
}

export interface BoardCountEvent {
  kind: 'count';
  boardId: string;
  total: number;
}
