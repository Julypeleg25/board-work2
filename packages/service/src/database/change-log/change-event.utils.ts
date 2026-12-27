import type { ChangeEvent, ChangeKind } from './change-event.types';
import type { ChangeLogRow } from './change-log.queries.types';

export const toChangeEvent = (row: ChangeLogRow): ChangeEvent => ({
  kind: row.kind as ChangeKind,
  changedId: row.eagle_id,
  changeKeys: row.keys,
  queryImpact: row.impact,
  changedFields: row.changed_fields,
  sourceTable: row.source_table,
});

export const hasQueryImpact = (change: ChangeEvent, queryImpact: number): boolean =>
  (change.queryImpact & queryImpact) !== 0;
