import type { ExpandedPresetSelection } from './board-query.types';

export const EMPTY_IDS: readonly string[] = [];
export const EMPTY_EXPANDED_PRESET_SELECTION: ExpandedPresetSelection = {
  foxIds: EMPTY_IDS,
  owlIds: EMPTY_IDS,
  boarIds: EMPTY_IDS,
};

export const GROUP_KEY_COLUMN_PREFIX = 'g';
export const FULL_GROUP_COUNT_COLUMN_PREFIX = 'n';
export const MAX_BOARD_RESULT_ITEMS = 10_000;

export const SELECTED_GROUP_LABEL_CTE_NAMES = {
  WOLF: 'selected_wolves',
  HAWK: 'selected_hawks',
} as const;
