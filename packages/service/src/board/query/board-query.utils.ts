import { FULL_GROUP_COUNT_COLUMN_PREFIX, GROUP_KEY_COLUMN_PREFIX } from './board-query.constants';
import type { FullGroupCountColumnName, GroupKeyColumnName } from './board-query.types';

/** The board statement's group-key column name for a grouping level (0 is outermost). */
export const getGroupKeyColumnName = (groupLevel: number): GroupKeyColumnName =>
  `${GROUP_KEY_COLUMN_PREFIX}${groupLevel}`;

/** The full, non-display-limited row-count column name for a grouping level. */
export const getFullGroupCountColumnName = (groupLevel: number): FullGroupCountColumnName =>
  `${FULL_GROUP_COUNT_COLUMN_PREFIX}${groupLevel}`;
