import type { Selection } from '@herd/contract';
import { buildSelectedRowsSql } from '../query/board-query.sql';
import type { ExpandedPresetSelection } from '../query/board-query.types';
import { FLAT_FIELD } from '../query/query-dependencies.constants';
import { SqlParameterBinder } from '../../database/sql-parameters';
import type { SqlStatement } from '../../database/sql.types';

const buildSourceOptionsSql = (
  sourceTable: 'herd.wolf' | 'herd.hawk' | 'herd.boar',
  selectionConditions: readonly string[],
): string => {
  if (!selectionConditions.length) return `'[]'::json`;

  return `(SELECT coalesce(json_agg(json_build_object('id', source_row.id, 'name', source_row.name)
                                   ORDER BY source_row.name, source_row.id), '[]')
            FROM ${sourceTable} source_row
           WHERE ${selectionConditions.join(' OR ')})`;
};

export const buildFilterOptionsStatement = (
  selection: Selection,
  expandedPresetSelection: ExpandedPresetSelection,
): SqlStatement => {
  const { wolfIds, hawkIds, boarIds } = selection;
  const sql = new SqlParameterBinder();
  const selectedEaglesSql = buildSelectedRowsSql(
    selection,
    expandedPresetSelection,
    [FLAT_FIELD.OTTER_ID, FLAT_FIELD.FANG, FLAT_FIELD.TANGLE, FLAT_FIELD.TANGLE_REASON],
    sql,
  );

  const wolfConditions: string[] = [];
  if (wolfIds?.length) wolfConditions.push(`source_row.id = ANY(${sql.bind(wolfIds)}::text[])`);
  if (hawkIds?.length) wolfConditions.push(`source_row."hawkIds" && ${sql.bind(hawkIds)}::varchar[]`);
  const wolvesSql = buildSourceOptionsSql('herd.wolf', wolfConditions);

  const hawksSql = buildSourceOptionsSql(
    'herd.hawk',
    hawkIds?.length ? [`source_row.id = ANY(${sql.bind(hawkIds)}::text[])`] : [],
  );

  const boarConditions: string[] = [];
  if (boarIds?.length) boarConditions.push(`source_row.id = ANY(${sql.bind(boarIds)}::text[])`);
  if (expandedPresetSelection.boarIds.length) {
    boarConditions.push(`source_row.id = ANY(${sql.bind(expandedPresetSelection.boarIds)}::text[])`);
  }
  const boarsSql = buildSourceOptionsSql('herd.boar', boarConditions);

  return {
    sql: `WITH selected_eagles AS MATERIALIZED (${selectedEaglesSql}),
       selected_otters AS MATERIALIZED (
         SELECT otter.id, otter.name FROM herd.otter otter
          WHERE otter.id IN (SELECT DISTINCT otter_id FROM selected_eagles WHERE otter_id IS NOT NULL))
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
  FROM selected_eagles selected_eagle
  JOIN selected_otters selected_otter ON selected_otter.id = selected_eagle.otter_id`,
    bindings: sql.bindings,
  };
};
