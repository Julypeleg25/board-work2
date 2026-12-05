import type { Knex } from 'knex';
import type { GroupOption, BoardGroup, BoardRowLabels } from '@herd/contract';
import type { GROUP_KEY_COLUMN_PREFIX, FULL_GROUP_COUNT_COLUMN_PREFIX } from './board-query.constants';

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

/** One member of an incrementally maintained board: `[eagle id, sort value, group key per level...]`. */
export type BoardMemberRow = readonly [
  id: string,
  sortValue: string | number | null,
  ...groupKeys: (string | null)[],
];

export interface BoardMembersQueryResult {
  readonly rows: readonly [{ readonly members: BoardMemberRow[] }];
}

/** The members read by one fetch, the preset expansion they were matched with, and the full statement's rows when shadowing. */
export interface BoardMembersResult {
  readonly members: readonly BoardMemberRow[];
  readonly expandedPresetSelection: ExpandedPresetSelection;
  readonly shadowRows?: BoardRowsResult;
}

/** One chunk of a board rows snapshot: its rows as JSON text. */
export interface BoardRowChunk {
  readonly row_count: number;
  readonly rows: string;
}

/** A changed eagle that is a member now, with its row as JSON text. */
export interface ChangedBoardRow {
  readonly id: string;
  readonly row: string;
}

/** The changed eagles that are members now, and the selected labels when they were asked for. */
export interface ChangedBoardRows {
  readonly rows: readonly ChangedBoardRow[];
  readonly labels?: BoardRowLabels;
}

/** Every member of a board in one snapshot of the read database. */
export interface BoardRowSnapshot {
  readonly total: number;
  /** JSON text per chunk, in the board's eagle order; at least one chunk, `[]` for a board without members. */
  readonly chunks: readonly string[];
  readonly labels?: BoardRowLabels;
}
