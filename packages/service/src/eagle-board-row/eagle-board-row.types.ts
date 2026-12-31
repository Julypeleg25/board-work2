import type { EAGLE_BOARD_ROW_COLUMN } from './eagle-board-row.constants';

export type EagleBoardRowColumn = (typeof EAGLE_BOARD_ROW_COLUMN)[keyof typeof EAGLE_BOARD_ROW_COLUMN];
