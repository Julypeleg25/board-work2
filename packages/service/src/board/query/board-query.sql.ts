import { BOARD_ROW_COLUMNS, GroupOption } from '@herd/contract';
import type { BoardCountQuery, BoardQuery, Selection } from '@herd/contract';
import { getGroupFields } from './query-dependencies.utils';
import { FLAT_FIELD, SORT_FIELDS } from './query-dependencies.constants';
import type { FlatField } from './query-dependencies.types';
import type { ExpandedPresetSelection, FlatStatement, GroupKeyColumn } from './board-query.types';
import { BOARD_ROW_CHUNK_SIZE, MAX_BOARD_ITEMS, SELECTED_GROUP_LABEL_TABLE } from './board-query.constants';
import { toFullGroupCountColumn, toGroupKeyColumn } from './board-query.utils';
import { SqlParameterBinder } from '../../database/sql-parameters';
import { buildSelectionConditions } from './board-selection.sql';
import { buildFilterConditions } from './board-filters.sql';
import { buildEagleSortSql, buildGroupValueSql, buildSortValueSql } from './board-grouping.sql';

/**
 * Rows a board or count includes: eagles with a moose reference, then the selection and active filters. Whether the
 * referenced moose exists is the separate `onlyExistingSites` filter. Filter options use the selection alone.
 */
const buildBoardRowConditions = (
  query: BoardCountQuery,
  expandedPresetSelection: ExpandedPresetSelection,
  sql: SqlParameterBinder,
): string[] => [
  'eagle_row.moose_id IS NOT NULL',
  ...buildSelectionConditions(query.selection, expandedPresetSelection, sql),
  ...buildFilterConditions(query.filters, sql),
];

/** Names of the selected wolves/hawks that label their groups, one WITH table per such grouping. */
const buildSelectedGroupLabelTables = (query: BoardQuery, sql: SqlParameterBinder): string[] => {
  const selectableGroups = [
    [GroupOption.WOLF, SELECTED_GROUP_LABEL_TABLE.WOLF, 'herd.wolf', query.selection.wolfIds],
    [GroupOption.HAWK, SELECTED_GROUP_LABEL_TABLE.HAWK, 'herd.hawk', query.selection.hawkIds],
  ] as const;
  const selectedLabelTables: string[] = [];
  for (const [groupOption, selectedLabelTable, sourceTable, selectedIds] of selectableGroups) {
    if (!query.groupBy.includes(groupOption) || !selectedIds?.length) continue;
    selectedLabelTables.push(
      `${selectedLabelTable} AS MATERIALIZED (
  SELECT source_row.id::text AS id, source_row.name FROM ${sourceTable} source_row
   WHERE source_row.id = ANY(${sql.bind(selectedIds)}::text[])
)`,
    );
  }
  return selectedLabelTables;
};

/**
 * Labels each matching row with its group keys, counts every group path in full, and ranks the paths so rows can
 * be read group by group. Paths are ranked level by level on the key's bytes (collation "C", the same on every
 * database); a null key and the literal 'null' share the text 'null', and the null key comes first. The tree
 * assembler lists sibling groups in the order their first row arrives, so this ranking is also the sibling order of
 * the returned tree. Past the group key expressions only the displayed-row columns and the group keys are kept: the
 * source columns those expressions read are not used again.
 */
const buildGroupPathTables = (
  displayedRowColumns: ReadonlySet<FlatField>,
  groupKeyExpressions: readonly string[],
  groupKeyColumns: readonly GroupKeyColumn[],
): string => {
  const groupKeyList = groupKeyColumns.join(', ');
  const deepestDepth = groupKeyColumns.length - 1;
  // A leaf group is one complete group path, so its full population is its own row count.
  const fullGroupCountExpressions = groupKeyColumns.map((_column, depth) =>
    depth === deepestDepth
      ? `leaf_row_count AS ${toFullGroupCountColumn(depth)}`
      : `sum(leaf_row_count) OVER (PARTITION BY ${groupKeyColumns.slice(0, depth + 1).join(', ')})::int AS ${toFullGroupCountColumn(depth)}`,
  );
  const groupPathOrderExpressions = groupKeyColumns.map(
    (groupKeyColumn) => `coalesce(${groupKeyColumn}, 'null') COLLATE "C", (${groupKeyColumn} IS NOT NULL)`,
  );
  const groupedRowColumns = [
    ...[...displayedRowColumns].map((column) => `eagle_row.${column}`),
    ...groupKeyExpressions,
  ];
  return `rows_with_group_keys AS MATERIALIZED (
  SELECT ${groupedRowColumns.join(', ')} FROM matching_rows eagle_row
), leaf_groups AS (
  SELECT ${groupKeyList}, count(*)::int AS leaf_row_count FROM rows_with_group_keys GROUP BY ${groupKeyList}
), group_paths AS MATERIALIZED (
  SELECT ${groupKeyList}, ${fullGroupCountExpressions.join(', ')},
    row_number() OVER (ORDER BY ${groupPathOrderExpressions.join(', ')}) AS group_path_rank
  FROM leaf_groups
)`;
};

/** Null-safe group key equality: a null key matches only a null key, never an empty string. */
const buildSameGroupKeySql = (column: GroupKeyColumn): string =>
  `coalesce(board_row.${column}, '') = coalesce(group_path.${column}, '') AND (board_row.${column} IS NULL) = (group_path.${column} IS NULL)`;

/**
 * One statement, so one database transaction: the exact total, full group counts, group-first traversal and one
 * global display limit. `json_agg` receives the limited rows in the subquery's order (nothing above the LIMIT can
 * reorder them), which the tree assembler relies on for leaf eagle order and sibling group order.
 */
export const buildBoardStatement = (
  query: BoardQuery,
  expandedPresetSelection: ExpandedPresetSelection,
): FlatStatement => {
  const sql = new SqlParameterBinder();
  // Bindings are appended in SQL text order: row conditions, label tables, group keys, then the limit.
  const rowConditions = buildBoardRowConditions(query, expandedPresetSelection, sql);
  const selectedLabelTables = buildSelectedGroupLabelTables(query, sql);
  const groupKeyColumns = query.groupBy.map((_option, depth) => toGroupKeyColumn(depth));
  const groupKeyExpressions = query.groupBy.map(
    (option, depth) => `${buildGroupValueSql(option, query.selection, sql)} AS ${groupKeyColumns[depth]}`,
  );
  const isGrouped = groupKeyColumns.length > 0;
  // The eagle ID and its sort field: everything a displayed row reads besides its group keys.
  const displayedRowColumns = new Set<FlatField>([FLAT_FIELD.EAGLE_ID, SORT_FIELDS[query.sort.field]]);
  const matchingRowColumns = new Set<FlatField>([
    ...displayedRowColumns,
    ...query.groupBy.flatMap((option) => getGroupFields(option, query.selection)),
  ]);
  const commonTableExpressions = [
    `matching_rows AS (
  SELECT ${[...matchingRowColumns].map((column) => `eagle_row.${column}`).join(', ')} FROM board.eagle_row eagle_row
   WHERE ${rowConditions.join('\n     AND ')}
)`,
    ...selectedLabelTables,
    ...(isGrouped ? [buildGroupPathTables(displayedRowColumns, groupKeyExpressions, groupKeyColumns)] : []),
  ];
  const displayedRowsSource = isGrouped
    ? `rows_with_group_keys board_row JOIN group_paths group_path ON ${groupKeyColumns.map(buildSameGroupKeySql).join(' AND ')}`
    : 'matching_rows board_row';
  const displayOrder = [
    ...(isGrouped ? ['group_path.group_path_rank'] : []),
    buildEagleSortSql(query.sort, 'board_row'),
  ];
  const displayedColumns = [
    'board_row.eagle_id AS id',
    ...groupKeyColumns.flatMap((column, depth) => [
      `board_row.${column}`,
      `group_path.${toFullGroupCountColumn(depth)}`,
    ]),
  ];
  return {
    sql: `WITH ${commonTableExpressions.join(',\n')}
SELECT (SELECT count(*) FROM matching_rows)::int AS total,
       (SELECT coalesce(json_agg(displayed_row), '[]'::json)
          FROM (SELECT ${displayedColumns.join(', ')}
                  FROM ${displayedRowsSource}
                 ORDER BY ${displayOrder.join(', ')}
                 LIMIT ${sql.bind(MAX_BOARD_ITEMS)}) displayed_row) AS rows`,
    bindings: sql.bindings,
  };
};

/**
 * Every matching eagle with what incremental board maintenance keeps per member: `[id, sort value, group key...]`,
 * not limited and not ordered. With `eagleIds`, only those of the given eagles that match now: the pod removes the
 * others from the board. Group keys and conditions are the board statement's own expressions.
 */
export const buildBoardMembersStatement = (
  query: BoardQuery,
  expandedPresetSelection: ExpandedPresetSelection,
  eagleIds?: readonly string[],
): FlatStatement => {
  const sql = new SqlParameterBinder();
  // Bindings are appended in SQL text order: label tables, group keys, row conditions, then the eagle IDs.
  const selectedLabelTables = buildSelectedGroupLabelTables(query, sql);
  const memberColumns = [
    'eagle_row.eagle_id',
    buildSortValueSql(query.sort),
    ...query.groupBy.map((option) => buildGroupValueSql(option, query.selection, sql)),
  ];
  const rowConditions = buildBoardRowConditions(query, expandedPresetSelection, sql);
  if (eagleIds) rowConditions.push(`eagle_row.eagle_id = ANY(${sql.bind(eagleIds)}::text[])`);
  return {
    sql: `${selectedLabelTables.length ? `WITH ${selectedLabelTables.join(',\n')}\n` : ''}SELECT coalesce(json_agg(json_build_array(${memberColumns.join(', ')})), '[]'::json) AS members
  FROM board.eagle_row eagle_row
 WHERE ${rowConditions.join('\n   AND ')}`,
    bindings: sql.bindings,
  };
};

/** One board row as JSON text, values in `BOARD_ROW_COLUMNS` order; text, so the pod passes it on without parsing. */
const BOARD_ROW_JSON_SQL = `json_build_array(${BOARD_ROW_COLUMNS.map((column) => `eagle_row.${column}`).join(', ')})::text`;

/**
 * Every member's row for a client that builds the board itself, as ready JSON text in chunks of
 * BOARD_ROW_CHUNK_SIZE rows in the board's eagle order, so the first chunk holds the top of an ungrouped board. A
 * board without members returns no chunk.
 */
export const buildBoardRowChunksStatement = (
  query: BoardQuery,
  expandedPresetSelection: ExpandedPresetSelection,
): FlatStatement => {
  const sql = new SqlParameterBinder();
  const rowConditions = buildBoardRowConditions(query, expandedPresetSelection, sql);

  return {
    sql: `SELECT count(*)::int AS row_count, '[' || string_agg(member.row_json, ',' ORDER BY member.position) || ']' AS rows
  FROM (SELECT ${BOARD_ROW_JSON_SQL} AS row_json,
               row_number() OVER (ORDER BY ${buildEagleSortSql(query.sort)}) AS position
          FROM board.eagle_row eagle_row
         WHERE ${rowConditions.join('\n           AND ')}) member
 GROUP BY (member.position - 1) / ${BOARD_ROW_CHUNK_SIZE}
 ORDER BY (member.position - 1) / ${BOARD_ROW_CHUNK_SIZE}`,
    bindings: sql.bindings,
  };
};

/** The rows of those of the given eagles that are members now; the others are to be removed from the client's board. */
export const buildChangedBoardRowsStatement = (
  query: BoardCountQuery,
  expandedPresetSelection: ExpandedPresetSelection,
  eagleIds: readonly string[],
): FlatStatement => {
  const sql = new SqlParameterBinder();
  const rowConditions = buildBoardRowConditions(query, expandedPresetSelection, sql);
  rowConditions.push(`eagle_row.eagle_id = ANY(${sql.bind(eagleIds)}::text[])`);

  return {
    sql: `SELECT eagle_row.eagle_id AS id, ${BOARD_ROW_JSON_SQL} AS row
  FROM board.eagle_row eagle_row
 WHERE ${rowConditions.join('\n   AND ')}`,
    bindings: sql.bindings,
  };
};

export const buildCountStatement = (
  query: BoardCountQuery,
  expandedPresetSelection: ExpandedPresetSelection,
): FlatStatement => {
  const sql = new SqlParameterBinder();
  const rowConditions = buildBoardRowConditions(query, expandedPresetSelection, sql);
  return {
    sql: `SELECT count(*)::int AS total FROM board.eagle_row eagle_row WHERE ${rowConditions.join('\n   AND ')}`,
    bindings: sql.bindings,
  };
};

/**
 * The given columns of every selected row, without filters or the existing-site check (used by filter options). Its
 * values are bound to the caller's binder, so the caller emits this SQL before any later placeholder.
 */
export const buildSelectedRowsSql = (
  selection: Selection,
  expandedPresetSelection: ExpandedPresetSelection,
  columns: readonly [FlatField, ...FlatField[]],
  sql: SqlParameterBinder,
): string => {
  const selectionConditions = buildSelectionConditions(selection, expandedPresetSelection, sql);

  return `SELECT ${columns.map((column) => `eagle_row.${column}`).join(', ')} FROM board.eagle_row eagle_row WHERE ${selectionConditions.join(' AND ')}`;
};
