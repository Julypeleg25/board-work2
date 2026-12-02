import type { AffectedResult, ChangeKind, ChangeOperation } from './change-event.types';

export const CHANGE_KIND = {
  EAGLE: 'eagle',
  FINDER_SELECTION: 'finder-selection',
  SOURCE_ROW: 'source-row',
} as const;

/** The kinds of result a change can affect; stored as the `impact` bits of `DATABASE_CHANGE_IMPACT`. */
export const AFFECTED_RESULT = {
  BOARD: 'board-results',
  ENTITY_DATA: 'entity-data',
  FILTER_OPTIONS: 'filter-options',
} as const;
export const CHANGE_OPERATION = { UPDATE: 'update', DELETE: 'delete' } as const;

/** Persisted PostgreSQL codes; application naming does not change stored values. Code 1 (retired bank eagles) is not written. */
export const DATABASE_CHANGE_KIND = {
  EAGLE: 0,
  FINDER_SELECTION: 2,
  SOURCE_ROW: 3,
} as const;

export const DATABASE_CHANGE_IMPACT = {
  BOARD: 1,
  ENTITY_DATA: 2,
  FILTER_OPTIONS: 4,
} as const;

export const DATABASE_CHANGE_OPERATION = { UPDATE: 'U', DELETE: 'D' } as const;

export const changeKindsByCode: ReadonlyMap<number, ChangeKind> = new Map([
  [DATABASE_CHANGE_KIND.EAGLE, CHANGE_KIND.EAGLE],
  [DATABASE_CHANGE_KIND.FINDER_SELECTION, CHANGE_KIND.FINDER_SELECTION],
  [DATABASE_CHANGE_KIND.SOURCE_ROW, CHANGE_KIND.SOURCE_ROW],
]);

export const changeOperationByCode: ReadonlyMap<string, ChangeOperation> = new Map([
  [DATABASE_CHANGE_OPERATION.UPDATE, CHANGE_OPERATION.UPDATE],
  [DATABASE_CHANGE_OPERATION.DELETE, CHANGE_OPERATION.DELETE],
]);

/** All supported non-empty impact bit combinations, with the decoded arrays shared across events. */
export const affectedResultsByImpactCode: ReadonlyMap<number, readonly AffectedResult[]> = new Map([
  [DATABASE_CHANGE_IMPACT.BOARD, [AFFECTED_RESULT.BOARD]],
  [DATABASE_CHANGE_IMPACT.ENTITY_DATA, [AFFECTED_RESULT.ENTITY_DATA]],
  [
    DATABASE_CHANGE_IMPACT.BOARD | DATABASE_CHANGE_IMPACT.ENTITY_DATA,
    [AFFECTED_RESULT.BOARD, AFFECTED_RESULT.ENTITY_DATA],
  ],
  [DATABASE_CHANGE_IMPACT.FILTER_OPTIONS, [AFFECTED_RESULT.FILTER_OPTIONS]],
  [
    DATABASE_CHANGE_IMPACT.BOARD | DATABASE_CHANGE_IMPACT.FILTER_OPTIONS,
    [AFFECTED_RESULT.BOARD, AFFECTED_RESULT.FILTER_OPTIONS],
  ],
  [
    DATABASE_CHANGE_IMPACT.ENTITY_DATA | DATABASE_CHANGE_IMPACT.FILTER_OPTIONS,
    [AFFECTED_RESULT.ENTITY_DATA, AFFECTED_RESULT.FILTER_OPTIONS],
  ],
  [
    DATABASE_CHANGE_IMPACT.BOARD | DATABASE_CHANGE_IMPACT.ENTITY_DATA | DATABASE_CHANGE_IMPACT.FILTER_OPTIONS,
    [AFFECTED_RESULT.BOARD, AFFECTED_RESULT.ENTITY_DATA, AFFECTED_RESULT.FILTER_OPTIONS],
  ],
]);
