export const BOARD_QUERY_KIND = {
  BOARD: 'board',
  COUNT: 'count',
  FILTER_OPTIONS: 'filter_options',
} as const;

export const GROUP_KEY_COLUMN_PREFIX = 'g';
export const FULL_GROUP_COUNT_COLUMN_PREFIX = 'n';
export const WGS84_SRID = 4326;

export const GROUP_LABEL_QUERY_NAMES = {
  WOLF: 'selected_wolves',
  HAWK: 'selected_hawks',
} as const;
