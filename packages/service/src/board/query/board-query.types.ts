import type { BoardGroup } from '@herd/contract';
import type {
  BOARD_QUERY_KIND,
  GROUP_KEY_COLUMN_PREFIX,
  FULL_GROUP_COUNT_COLUMN_PREFIX,
} from './board-query.constants';

export type BoardQueryKind = (typeof BOARD_QUERY_KIND)[keyof typeof BOARD_QUERY_KIND];

export interface ExpandedPresetSelection {
  readonly foxIds: readonly string[];
  readonly owlIds: readonly string[];
  readonly boarIds: readonly string[];
}

export interface BoardQueryFetchResult<TQueryResult> {
  readonly queryResult: TQueryResult;
  readonly expandedPresetSelection?: ExpandedPresetSelection;
}

export interface BoardCountRow {
  readonly total: number;
}

export type GroupKeyColumnName = `${typeof GROUP_KEY_COLUMN_PREFIX}${number}`;
export type FullGroupCountColumnName = `${typeof FULL_GROUP_COUNT_COLUMN_PREFIX}${number}`;

interface BoardSqlRow {
  readonly id: string;
  readonly [groupKey: GroupKeyColumnName]: string | null;
  readonly [fullGroupCount: FullGroupCountColumnName]: number;
}

export interface BoardRowsResult {
  readonly total: number;
  readonly rows: readonly BoardSqlRow[];
}

export interface BoardGroupBuildState extends Omit<BoardGroup, 'childIds' | 'eagleIds'> {
  childIds: string[];
  eagleIds: string[];
}

export type BoardGroupLevel = Pick<
  BoardGroupBuildState,
  'parentId' | 'depth' | 'option' | 'key' | 'fullEagleCount'
>;

export type BoardGroupsById = Record<string, BoardGroupBuildState>;
