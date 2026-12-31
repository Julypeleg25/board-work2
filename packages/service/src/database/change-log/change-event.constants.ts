export const CHANGE_KIND = {
  EAGLE: 0,
  FINDER_SELECTION: 1,
  SOURCE_ROW: 2,
} as const;

export const QUERY_IMPACT = {
  BOARD: 1 << 0,
  ENTITY_DATA: 1 << 1,
  FILTER_OPTIONS: 1 << 2,
} as const;
