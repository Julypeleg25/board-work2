import type { BoardGroup } from '@herd/models';
import type { Knex } from 'knex';
import type { ExpandedPresetSelection } from '../../eagle-selection/preset-selection.types';
import type {
  BOARD_QUERY_KIND,
  GROUP_KEY_COLUMN_PREFIX,
  FULL_GROUP_COUNT_COLUMN_PREFIX,
} from './board-query.constants';

export type BoardQueryKind = (typeof BOARD_QUERY_KIND)[keyof typeof BOARD_QUERY_KIND];

export interface BoardQueryFetchResult<TQueryResult> {
  readonly queryResult: TQueryResult;
  readonly expandedPresetSelection: ExpandedPresetSelection;
}

export type PresetQueryCallback<TQueryResult> = (
  transaction: Knex.Transaction,
  expandedPresetSelection: ExpandedPresetSelection,
) => Promise<TQueryResult>;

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

export interface MutableBoardGroup extends Omit<BoardGroup, 'eagleCount' | 'childIds' | 'eagleIds'> {
  eagleCount: number;
  childIds: string[];
  eagleIds: string[];
}

export type BoardGroupLevel = Pick<
  MutableBoardGroup,
  'parentId' | 'depth' | 'option' | 'key' | 'fullEagleCount'
>;

export type BoardGroupsById = Record<string, MutableBoardGroup>;
