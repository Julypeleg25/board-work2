import type { Selection } from '@herd/contract';
import { buildSelectionConditions } from '../../board/query/board-selection.sql';
import { SqlParameterBinder } from '../../database/sql-parameters';
import type { ExpandedPresetSelection } from '../../board/query/board-query.types';
import type { SqlStatement } from '../../database/sql.types';

/** Every eagle the selection matches, unordered, without the board display cap or the board's moose requirement. */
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

/**
 * The supplied eagles whose moose code contains the search text, unordered. strpos matches a literal, case-sensitive
 * substring: %, _ and backslash are ordinary characters, an empty text matches every non-null code. Rows are unique
 * per eagle_id, so duplicate supplied IDs return each eagle once.
 */
export const FIND_EAGLE_IDS_BY_MOOSE_CODE_SQL = `SELECT eagle_row.eagle_id AS id
  FROM board.eagle_row eagle_row
 WHERE eagle_row.eagle_id = ANY(?::text[])
   AND strpos(eagle_row.moose_code, ?) > 0`;
