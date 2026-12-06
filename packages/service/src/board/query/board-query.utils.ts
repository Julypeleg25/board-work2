import { FULL_GROUP_COUNT_COLUMN_PREFIX, GROUP_KEY_COLUMN_PREFIX } from './board-query.constants';
import type { FullGroupCountColumnName, GroupKeyColumnName } from './board-query.types';

export const getGroupKeyColumnName = (groupLevel: number): GroupKeyColumnName =>
  `${GROUP_KEY_COLUMN_PREFIX}${groupLevel}`;

export const getFullGroupCountColumnName = (groupLevel: number): FullGroupCountColumnName =>
  `${FULL_GROUP_COUNT_COLUMN_PREFIX}${groupLevel}`;
