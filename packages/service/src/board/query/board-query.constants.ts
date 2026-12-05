import type { ExpandedPresetSelection } from './board-query.types';

/** Shared by every caller without presets; never modified. */
export const EMPTY_IDS: readonly string[] = [];
export const EMPTY_PRESET_SELECTION: ExpandedPresetSelection = {
  foxIds: EMPTY_IDS,
  owlIds: EMPTY_IDS,
  boarIds: EMPTY_IDS,
};

/** Output column prefixes of the board statement, kept short because every displayed row repeats them. */
export const GROUP_KEY_COLUMN_PREFIX = 'g';
export const FULL_GROUP_COUNT_COLUMN_PREFIX = 'n';
export const MAX_BOARD_ITEMS = 10_000;
/** Rows per message of a board rows snapshot. */
export const BOARD_ROW_CHUNK_SIZE = 2_000;

/** WITH tables holding the names of selected wolves/hawks, read in the same database transaction as the board rows. */
export const SELECTED_GROUP_LABEL_TABLE = {
  WOLF: 'selected_wolves',
  HAWK: 'selected_hawks',
} as const;
