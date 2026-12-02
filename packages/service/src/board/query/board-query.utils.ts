import { FULL_GROUP_COUNT_COLUMN_PREFIX, GROUP_KEY_COLUMN_PREFIX } from './board-query.constants';
import type { FullGroupCountColumn, GroupKeyColumn } from './board-query.types';

/** The board statement's group key column for one grouping level (0 = outermost). */
export const toGroupKeyColumn = (depth: number): GroupKeyColumn => `${GROUP_KEY_COLUMN_PREFIX}${depth}`;

/** The board statement's full (not display-limited) row count column for one grouping level. */
export const toFullGroupCountColumn = (depth: number): FullGroupCountColumn =>
  `${FULL_GROUP_COUNT_COLUMN_PREFIX}${depth}`;
