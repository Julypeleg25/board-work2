import type { GroupOption, BoardGroup } from '@herd/contract';
import type { GROUP_KEY_COLUMN_PREFIX, FULL_GROUP_COUNT_COLUMN_PREFIX } from './board-query.constants';

export type BoardQueryKind = 'board' | 'count' | 'filter_options';

export interface ExpandedPresetSelection {
  readonly foxIds: readonly string[];
  readonly owlIds: readonly string[];
  readonly boarIds: readonly string[];
}

export interface BoardQueryFetchResult<TQueryResult> {
  readonly queryResult: TQueryResult;
  readonly expandedPresetSelection?: ExpandedPresetSelection;
}

export interface BoardCountQueryResult {
  readonly rows: readonly [{ readonly total: number }];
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

export interface BoardRowsQueryResult {
  readonly rows: readonly [BoardRowsResult];
}

export interface BuildBoardTreeInput extends BoardRowsResult {
  readonly limit: number;
  readonly groupBy: readonly GroupOption[];
}

export interface BoardGroupBuildState extends Omit<BoardGroup, 'childIds' | 'eagleIds'> {
  childIds: string[];
  eagleIds: string[];
}
