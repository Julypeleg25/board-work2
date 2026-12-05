import type { Knex } from 'knex';
import type { GroupOption, BoardGroup } from '@herd/contract';
import type { GROUP_KEY_COLUMN_PREFIX, FULL_GROUP_COUNT_COLUMN_PREFIX } from './board-query.constants';

/** Live board results, closed-board counts and open filter panels' options. */
export type BoardQueryKind = 'board' | 'count' | 'filter_options';

/** The fox, owl and boar IDs the selected presets include (not the preset IDs themselves). */
export interface ExpandedPresetSelection {
  readonly foxIds: readonly string[];
  readonly owlIds: readonly string[];
  readonly boarIds: readonly string[];
}

export interface BoardCountQueryResult {
  readonly rows: readonly [{ readonly total: number }];
}

export interface FlatStatement {
  sql: string;
  bindings: Knex.RawBinding[];
}

export type BoardRowAlias = 'eagle_row' | 'board_row';

export type GroupKeyColumn = `${typeof GROUP_KEY_COLUMN_PREFIX}${number}`;
export type FullGroupCountColumn = `${typeof FULL_GROUP_COUNT_COLUMN_PREFIX}${number}`;

/** One displayed row of the board statement: the eagle, then each level's group key and full group population. */
export interface BoardSqlRow {
  readonly id: string;
  readonly [groupKey: GroupKeyColumn]: string | null;
  readonly [fullGroupCount: FullGroupCountColumn]: number;
}

/** The exact total and the displayed rows, in board order. */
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

/** A group while the tree is being built; returned to callers as a read-only BoardGroup. */
export interface MutableBoardGroup extends Omit<BoardGroup, 'childIds' | 'eagleIds'> {
  childIds: string[];
  eagleIds: string[];
}
