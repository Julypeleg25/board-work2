import type { ExpandedPresetSelection } from './board-query.types';

export const EMPTY_EXPANDED_PRESET_SELECTION: ExpandedPresetSelection = {
  foxIds: [],
  owlIds: [],
  boarIds: [],
};

export const BOARD_QUERY_KIND = {
  BOARD: 'board',
  COUNT: 'count',
  FILTER_OPTIONS: 'filter_options',
} as const;

export const GROUP_KEY_COLUMN_PREFIX = 'g';
export const FULL_GROUP_COUNT_COLUMN_PREFIX = 'n';
export const MAX_BOARD_RESULT_ITEMS = 10_000;

export const SELECTED_GROUP_LABEL_CTE_NAMES = {
  WOLF: 'selected_wolves',
  HAWK: 'selected_hawks',
} as const;
