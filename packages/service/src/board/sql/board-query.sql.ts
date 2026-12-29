import { GroupOption } from '@herd/models';
import type { BoardCountQuery, BoardQuery } from '@herd/models';
import { getGroupFields } from '../query-dependencies/query-dependencies.utils';
import { EAGLE_BOARD_ROW_COLUMN } from '../../eagle-board-row/eagle-board-row.constants';
import { SORT_FIELDS } from '../query-dependencies/query-dependencies.constants';
import type { EagleBoardRowColumn } from '../../eagle-board-row/eagle-board-row.types';
import type { GroupKeyColumnName } from '../query/board-query.types';
import type { ExpandedPresetSelection } from '../../eagle-selection/preset-selection.types';
import { GROUP_LABEL_QUERY_NAMES } from './board-sql.constants';
import { getFullGroupCountColumnName, getGroupKeyColumnName } from '../query/board-query.utils';
import { SqlParameterBinder } from '../../database/sql-parameters';
import type { SqlStatement } from '../../database/sql.types';
import { buildEagleSelectionConditions } from '../../eagle-selection/eagle-selection.sql';
import { buildFilterConditions } from './board-filters.sql';
import { buildEagleSortSql, buildGroupKeySql } from './board-grouping.sql';

const buildBoardEagleConditions = (
  query: BoardCountQuery,
  expandedPresetSelection: ExpandedPresetSelection,
  parameters: SqlParameterBinder,
): string[] => [
  `eagle_row.${EAGLE_BOARD_ROW_COLUMN.MOOSE_ID} IS NOT NULL`,
  ...buildEagleSelectionConditions(query.selection, expandedPresetSelection, parameters),
  ...buildFilterConditions(query.filters, parameters),
];

const buildGroupLabelQueries = (query: BoardQuery, parameters: SqlParameterBinder): string[] => {
  const selectableGroups = [
    [GroupOption.WOLF, GROUP_LABEL_QUERY_NAMES.WOLF, 'herd.wolf', query.selection.wolfIds],
    [GroupOption.HAWK, GROUP_LABEL_QUERY_NAMES.HAWK, 'herd.hawk', query.selection.hawkIds],
  ] as const;
  const groupLabelQueries: string[] = [];

  for (const [groupOption, groupLabelQueryName, sourceTable, selectedIds] of selectableGroups) {
    if (!query.groupBy.includes(groupOption) || !selectedIds?.length) continue;
    groupLabelQueries.push(
      `${groupLabelQueryName} AS MATERIALIZED (
  SELECT source_row.id::text AS id, source_row.name FROM ${sourceTable} source_row
   WHERE source_row.id = ANY(${parameters.bind(selectedIds)}::text[])
)`,
    );
  }

  return groupLabelQueries;
};

const buildGroupPathTables = (
  displayedRowColumns: ReadonlySet<EagleBoardRowColumn>,
  groupKeyExpressions: readonly string[],
  groupKeyColumns: readonly GroupKeyColumnName[],
): string => {
  const groupKeyList = groupKeyColumns.join(', ');
  const deepestDepth = groupKeyColumns.length - 1;
  const fullGroupCountExpressions = groupKeyColumns.map((_column, depth) =>
    depth === deepestDepth
      ? `leaf_row_count AS ${getFullGroupCountColumnName(depth)}`
      : `sum(leaf_row_count) OVER (PARTITION BY ${groupKeyColumns.slice(0, depth + 1).join(', ')})::int AS ${getFullGroupCountColumnName(depth)}`,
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

const buildGroupKeyJoinSql = (column: GroupKeyColumnName): string =>
  `coalesce(board_row.${column}, '') = coalesce(group_path.${column}, '') AND (board_row.${column} IS NULL) = (group_path.${column} IS NULL)`;

export const buildBoardStatement = (
  query: BoardQuery,
  expandedPresetSelection: ExpandedPresetSelection,
  resultLimit: number,
): SqlStatement => {
  const parameters = new SqlParameterBinder();
  const boardEagleConditions = buildBoardEagleConditions(query, expandedPresetSelection, parameters);
  const groupLabelQueries = buildGroupLabelQueries(query, parameters);
  const groupKeyColumns = query.groupBy.map((_option, depth) => getGroupKeyColumnName(depth));
  const groupKeyExpressions = query.groupBy.map(
    (option, depth) =>
      `${buildGroupKeySql(option, query.selection, parameters)} AS ${groupKeyColumns[depth]}`,
  );
  const isGrouped = groupKeyColumns.length > 0;
  const displayedRowColumns = new Set<EagleBoardRowColumn>([
    EAGLE_BOARD_ROW_COLUMN.EAGLE_ID,
    SORT_FIELDS[query.sort.field],
  ]);
  const matchingRowColumns = new Set<EagleBoardRowColumn>([
    ...displayedRowColumns,
    ...query.groupBy.flatMap((option) => getGroupFields(option, query.selection)),
  ]);
  const commonTableExpressions = [
    `matching_rows AS (
  SELECT ${[...matchingRowColumns].map((column) => `eagle_row.${column}`).join(', ')} FROM board.eagle_row eagle_row
   WHERE ${boardEagleConditions.join('\n     AND ')}
)`,
    ...groupLabelQueries,
    ...(isGrouped ? [buildGroupPathTables(displayedRowColumns, groupKeyExpressions, groupKeyColumns)] : []),
  ];
  const displayedRowsSource = isGrouped
    ? `rows_with_group_keys board_row JOIN group_paths group_path ON ${groupKeyColumns.map(buildGroupKeyJoinSql).join(' AND ')}`
    : 'matching_rows board_row';
  const displayOrder = [...(isGrouped ? ['group_path.group_path_rank'] : []), buildEagleSortSql(query.sort)];
  const displayedColumns = [
    `board_row.${EAGLE_BOARD_ROW_COLUMN.EAGLE_ID} AS id`,
    ...groupKeyColumns.flatMap((column, depth) => [
      `board_row.${column}`,
      `group_path.${getFullGroupCountColumnName(depth)}`,
    ]),
  ];

  return {
    sql: `WITH ${commonTableExpressions.join(',\n')}
SELECT (SELECT count(*) FROM matching_rows)::int AS total,
       (SELECT coalesce(json_agg(displayed_row), '[]'::json)
          FROM (SELECT ${displayedColumns.join(', ')}
                  FROM ${displayedRowsSource}
                 ORDER BY ${displayOrder.join(', ')}
                 LIMIT ${parameters.bind(resultLimit)}) displayed_row) AS rows`,
    bindings: parameters.bindings,
  };
};

export const buildCountStatement = (
  query: BoardCountQuery,
  expandedPresetSelection: ExpandedPresetSelection,
): SqlStatement => {
  const parameters = new SqlParameterBinder();
  const boardEagleConditions = buildBoardEagleConditions(query, expandedPresetSelection, parameters);

  return {
    sql: `SELECT count(*)::int AS total FROM board.eagle_row eagle_row WHERE ${boardEagleConditions.join('\n   AND ')}`,
    bindings: parameters.bindings,
  };
};

export const buildEagleSearchStatement = (
  query: BoardCountQuery,
  expandedPresetSelection: ExpandedPresetSelection,
): SqlStatement => {
  const parameters = new SqlParameterBinder();
  const boardEagleConditions = buildBoardEagleConditions(query, expandedPresetSelection, parameters);

  return {
    sql: `SELECT eagle_row.${EAGLE_BOARD_ROW_COLUMN.EAGLE_ID} AS id FROM board.eagle_row eagle_row WHERE ${boardEagleConditions.join('\n   AND ')}
 ORDER BY eagle_row.${EAGLE_BOARD_ROW_COLUMN.EAGLE_ID}`,
    bindings: parameters.bindings,
  };
};
