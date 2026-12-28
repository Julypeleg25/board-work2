import type { EagleSelection } from '@herd/models';
import type { Knex } from 'knex';
import { buildEagleSelectionConditions } from '../../eagle-selection/eagle-selection.sql';
import { fetchPresetSelection } from '../../eagle-selection/preset-selection.queries';
import { SqlParameterBinder } from '../../database/sql-parameters';
import { fetchRows } from '../../database/sql.utils';
import type { ExpandedPresetSelection } from '../../eagle-selection/preset-selection.types';
import type { SqlStatement } from '../../database/sql.types';

export const buildEagleIdsBySelectionStatement = (
  selection: EagleSelection,
  expandedPresetSelection: ExpandedPresetSelection,
): SqlStatement => {
  const parameters = new SqlParameterBinder();
  const selectionConditions = buildEagleSelectionConditions(selection, expandedPresetSelection, parameters);

  return {
    sql: `SELECT eagle_row.eagle_id AS id FROM board.eagle_row eagle_row WHERE ${selectionConditions.join(' AND ')}`,
    bindings: parameters.bindings,
  };
};

export const fetchEagleIdsBySelection = async (
  selection: EagleSelection,
  transaction: Knex.Transaction,
): Promise<string[]> => {
  const expandedPresetSelection = await fetchPresetSelection(selection.presetIds, transaction);
  const rows = await fetchRows<{ id: string }>(
    transaction,
    buildEagleIdsBySelectionStatement(selection, expandedPresetSelection),
  );

  return rows.map(({ id }) => id);
};
