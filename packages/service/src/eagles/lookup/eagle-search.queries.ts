import type { Selection } from '@herd/contract';
import { buildSelectionConditions } from '../../board/query/board-selection.sql';
import { SqlParameterBinder } from '../../database/sql-parameters';
import type { ExpandedPresetSelection } from '../../board/query/board-query.types';
import type { SqlStatement } from '../../database/sql.types';

export const buildEagleIdsBySelectionStatement = (
  selection: Selection,
  expandedPresetSelection: ExpandedPresetSelection,
): SqlStatement => {
  const sqlParameters = new SqlParameterBinder();
  const selectionConditions = buildSelectionConditions(selection, expandedPresetSelection, sqlParameters);

  return {
    sql: `SELECT eagle_row.eagle_id AS id FROM board.eagle_row eagle_row WHERE ${selectionConditions.join(' AND ')}`,
    bindings: sqlParameters.bindings,
  };
};
