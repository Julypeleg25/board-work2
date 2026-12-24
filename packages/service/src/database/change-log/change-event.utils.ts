import { CHANGE_KIND } from './change-event.constants';
import type { ChangeEvent, ChangeKind } from './change-event.types';
import type { ChangeLogRow } from './change-log.queries.types';

const changeKinds: ReadonlySet<number> = new Set(Object.values(CHANGE_KIND));

export const toChangeEvent = (row: ChangeLogRow): ChangeEvent => {
  if (!changeKinds.has(row.kind)) {
    throw new Error(`Unknown database change kind: ${row.kind}`);
  }

  return {
    kind: row.kind as ChangeKind,
    entityId: row.eagle_id,
    changeKeys: row.keys,
    queryImpact: row.impact,
    changedFields: row.changed_fields,
    sourceTable: row.source_table,
  };
};

export const isImpactedByChange = (queryImpact: number, change: ChangeEvent): boolean =>
  (change.queryImpact & queryImpact) !== 0;
