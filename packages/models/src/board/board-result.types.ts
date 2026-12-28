import type { GroupOption } from './board-query.constants';

export interface BoardGroup {
  readonly id: string;
  readonly parentId: string;
  readonly depth: number;
  readonly option: GroupOption;
  readonly key: string | null;
  readonly eagleCount: number;
  readonly fullEagleCount: number;
  readonly childIds: readonly string[];
  readonly eagleIds: readonly string[];
}

export interface BoardResult {
  readonly total: number;
  readonly limitedCount: number;
  readonly eagleIds: readonly string[];
  readonly rootGroupIds: readonly string[];
  readonly groups: Readonly<Record<string, BoardGroup>>;
}

export interface BoardResultEvent {
  readonly boardId: string;
  readonly result: BoardResult;
}

export interface BoardCountEvent {
  readonly boardId: string;
  readonly total: number;
}
