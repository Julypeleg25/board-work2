import { changeKindByCode, changeOperationByCode, queryTypesByImpact } from './change-event.constants';
import type { ChangeEvent } from './change-event.types';
import type { ChangeLogRow } from './change-log.queries.types';

export const toChangeEvent = (row: ChangeLogRow): ChangeEvent => {
  const kind = changeKindByCode.get(row.kind);
  if (!kind) {
    throw new Error(`Unknown database change kind: ${row.kind}`);
  }

  const operation = changeOperationByCode.get(row.operation);
  if (!operation) {
    throw new Error(`Unknown database change operation: ${row.operation}`);
  }

  const affectedQueryTypes = queryTypesByImpact.get(row.impact);
  if (!affectedQueryTypes) {
    throw new Error(`Unknown database change impact: ${row.impact}`);
  }

  return {
    kind,
    entityId: row.eagle_id,
    operation,
    changeKeys: row.keys,
    affectedQueryTypes,
    changedFields: row.changed_fields,
    sourceTable: row.source_table,
  };
};
