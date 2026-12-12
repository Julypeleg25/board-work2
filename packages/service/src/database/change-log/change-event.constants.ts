export const CHANGE_KIND = {
  EAGLE: 0,
  FINDER_SELECTION: 2,
  SOURCE_ROW: 3,
} as const;

export const CHANGE_OPERATION = { UPDATE: 'U', DELETE: 'D' } as const;

export const QUERY_IMPACT = {
  BOARD: 1,
  ENTITY_DATA: 2,
  FILTER_OPTIONS: 4,
} as const;
