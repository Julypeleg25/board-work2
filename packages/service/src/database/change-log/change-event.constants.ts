import type { AffectedQueryType, ChangeKind, ChangeOperation } from './change-event.types';

/** Application change kinds mapped from stored database codes. */
export const CHANGE_KIND = {
  EAGLE: 'eagle',
  FINDER_SELECTION: 'finder-selection',
  SOURCE_ROW: 'source-row',
} as const;

/** Query types a change can affect; `impact` stores them as a bitmask. */
export const AFFECTED_QUERY_TYPE = {
  BOARD: 'board-results',
  ENTITY_DATA: 'entity-data',
  FILTER_OPTIONS: 'filter-options',
} as const;

/** Application operation names mapped from stored database codes. */
export const CHANGE_OPERATION = { UPDATE: 'update', DELETE: 'delete' } as const;

/** Values stored in `board.change_log.kind`; code 1 (retired bank eagles) is not written. */
export const DATABASE_CHANGE_KIND_CODE = {
  EAGLE: 0,
  FINDER_SELECTION: 2,
  SOURCE_ROW: 3,
} as const;

/** Bitmask values stored in `board.change_log.impact`. */
export const DATABASE_QUERY_IMPACT = {
  BOARD: 1,
  ENTITY_DATA: 2,
  FILTER_OPTIONS: 4,
} as const;

/** Operation values stored in `board.change_log.operation`. */
export const DATABASE_CHANGE_OPERATION_CODE = { UPDATE: 'U', DELETE: 'D' } as const;

export const changeKindByCode: ReadonlyMap<number, ChangeKind> = new Map([
  [DATABASE_CHANGE_KIND_CODE.EAGLE, CHANGE_KIND.EAGLE],
  [DATABASE_CHANGE_KIND_CODE.FINDER_SELECTION, CHANGE_KIND.FINDER_SELECTION],
  [DATABASE_CHANGE_KIND_CODE.SOURCE_ROW, CHANGE_KIND.SOURCE_ROW],
]);

export const changeOperationByCode: ReadonlyMap<string, ChangeOperation> = new Map([
  [DATABASE_CHANGE_OPERATION_CODE.UPDATE, CHANGE_OPERATION.UPDATE],
  [DATABASE_CHANGE_OPERATION_CODE.DELETE, CHANGE_OPERATION.DELETE],
]);

/** Supported non-empty impact combinations, decoded to arrays shared across change events. */
export const queryTypesByImpact: ReadonlyMap<number, readonly AffectedQueryType[]> = new Map([
  [DATABASE_QUERY_IMPACT.BOARD, [AFFECTED_QUERY_TYPE.BOARD]],
  [DATABASE_QUERY_IMPACT.ENTITY_DATA, [AFFECTED_QUERY_TYPE.ENTITY_DATA]],
  [
    DATABASE_QUERY_IMPACT.BOARD | DATABASE_QUERY_IMPACT.ENTITY_DATA,
    [AFFECTED_QUERY_TYPE.BOARD, AFFECTED_QUERY_TYPE.ENTITY_DATA],
  ],
  [DATABASE_QUERY_IMPACT.FILTER_OPTIONS, [AFFECTED_QUERY_TYPE.FILTER_OPTIONS]],
  [
    DATABASE_QUERY_IMPACT.BOARD | DATABASE_QUERY_IMPACT.FILTER_OPTIONS,
    [AFFECTED_QUERY_TYPE.BOARD, AFFECTED_QUERY_TYPE.FILTER_OPTIONS],
  ],
  [
    DATABASE_QUERY_IMPACT.ENTITY_DATA | DATABASE_QUERY_IMPACT.FILTER_OPTIONS,
    [AFFECTED_QUERY_TYPE.ENTITY_DATA, AFFECTED_QUERY_TYPE.FILTER_OPTIONS],
  ],
  [
    DATABASE_QUERY_IMPACT.BOARD | DATABASE_QUERY_IMPACT.ENTITY_DATA | DATABASE_QUERY_IMPACT.FILTER_OPTIONS,
    [AFFECTED_QUERY_TYPE.BOARD, AFFECTED_QUERY_TYPE.ENTITY_DATA, AFFECTED_QUERY_TYPE.FILTER_OPTIONS],
  ],
]);
