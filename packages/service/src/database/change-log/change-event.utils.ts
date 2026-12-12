import { CHANGE_KIND, CHANGE_OPERATION } from './change-event.constants';
import type { ChangeEvent, ChangeKind, ChangeOperation } from './change-event.types';
import type { ChangeLogRow } from './change-log.queries.types';

const changeKinds: ReadonlySet<number> = new Set(Object.values(CHANGE_KIND));
const changeOperations: ReadonlySet<string> = new Set(Object.values(CHANGE_OPERATION));

export const toChangeEvent = (row: ChangeLogRow): ChangeEvent => {
  if (!changeKinds.has(row.kind)) {
    throw new Error(`Unknown database change kind: ${row.kind}`);
  }
  if (!changeOperations.has(row.operation)) {
    throw new Error(`Unknown database change operation: ${row.operation}`);
  }

  return {
    kind: row.kind as ChangeKind,
    entityId: row.eagle_id,
    operation: row.operation as ChangeOperation,
    changeKeys: row.keys,
    queryImpact: row.impact,
    changedFields: row.changed_fields,
    sourceTable: row.source_table,
  };
};

export const isImpactedByChange = (queryImpact: number, change: ChangeEvent): boolean =>
  (change.queryImpact & queryImpact) !== 0;
