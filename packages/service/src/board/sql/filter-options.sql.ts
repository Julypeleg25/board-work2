import type { EagleSelection } from '@herd/models';
import {
  buildEagleSelectionConditions,
  getSelectedIdsWithPresets,
} from '../../eagle-selection/eagle-selection.sql';
import type { ExpandedPresetSelection } from '../../eagle-selection/preset-selection.types';
import { EAGLE_BOARD_ROW_COLUMN } from '../../eagle-board-row/eagle-board-row.constants';
import { SqlParameterBinder } from '../../database/sql-parameters';
import type { SqlStatement } from '../../database/sql.types';
import type { SourceOptionsTable } from './filter-options.sql.types';

const buildSourceOptionsSql = (
  sourceTable: SourceOptionsTable,
  selectionConditions: readonly string[],
): string => {
  if (!selectionConditions.length) return `'[]'::json`;

  return `(SELECT coalesce(json_agg(json_build_object('id', source_row.id, 'name', source_row.name)
                                   ORDER BY source_row.name, source_row.id), '[]')
            FROM ${sourceTable} source_row
           WHERE ${selectionConditions.join(' OR ')})`;
};

export const buildFilterOptionsStatement = (
  selection: EagleSelection,
  expandedPresetSelection: ExpandedPresetSelection,
): SqlStatement => {
  const { wolfIds, hawkIds, boarIds } = selection;
  const parameters = new SqlParameterBinder();
  const selectionConditions = buildEagleSelectionConditions(selection, expandedPresetSelection, parameters);

  const wolfConditions: string[] = [];
  if (wolfIds?.length) wolfConditions.push(`source_row.id = ANY(${parameters.bind(wolfIds)}::text[])`);
  if (hawkIds?.length) wolfConditions.push(`source_row."hawkIds" && ${parameters.bind(hawkIds)}::varchar[]`);
  const wolvesSql = buildSourceOptionsSql('herd.wolf', wolfConditions);

  const hawksSql = buildSourceOptionsSql(
    'herd.hawk',
    hawkIds?.length ? [`source_row.id = ANY(${parameters.bind(hawkIds)}::text[])`] : [],
  );

  const selectedBoarIds = getSelectedIdsWithPresets(boarIds, expandedPresetSelection.boarIds);
  const boarsSql = buildSourceOptionsSql(
    'herd.boar',
    selectedBoarIds.length ? [`source_row.id = ANY(${parameters.bind(selectedBoarIds)}::text[])`] : [],
  );

  return {
    sql: `WITH selected_eagles AS MATERIALIZED (
         SELECT eagle_row.${EAGLE_BOARD_ROW_COLUMN.OTTER_ID}, eagle_row.${EAGLE_BOARD_ROW_COLUMN.FANG}, eagle_row.${EAGLE_BOARD_ROW_COLUMN.TANGLE}, eagle_row.${EAGLE_BOARD_ROW_COLUMN.TANGLE_REASON}
           FROM board.eagle_row eagle_row
          WHERE ${selectionConditions.join(' AND ')}),
       selected_otters AS MATERIALIZED (
         SELECT otter.id, otter.name FROM herd.otter otter
          WHERE otter.id IN (SELECT otter_id FROM selected_eagles WHERE otter_id IS NOT NULL))
SELECT (SELECT coalesce(json_agg(json_build_object('id', otter.id, 'name', otter.name) ORDER BY otter.name, otter.id), '[]')
          FROM selected_otters otter) AS otters,
       coalesce(json_agg(DISTINCT selected_eagle.fang ORDER BY selected_eagle.fang)
         FILTER (WHERE selected_eagle.fang IS NOT NULL), '[]') AS fangs,
       coalesce(json_agg(DISTINCT selected_eagle.tangle ORDER BY selected_eagle.tangle)
         FILTER (WHERE selected_eagle.tangle IS NOT NULL AND selected_eagle.tangle <> ''), '[]') AS tangles,
       coalesce(json_agg(DISTINCT selected_eagle.tangle_reason ORDER BY selected_eagle.tangle_reason)
         FILTER (WHERE selected_eagle.tangle_reason IS NOT NULL AND selected_eagle.tangle_reason <> ''), '[]')
         AS "tangleReasons",
       ${wolvesSql} AS wolves,
       ${hawksSql} AS hawks,
       ${boarsSql} AS boars
  FROM selected_eagles selected_eagle`,
    bindings: parameters.bindings,
  };
};
