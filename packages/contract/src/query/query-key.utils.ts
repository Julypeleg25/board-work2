import type { BoardCountQuery, BoardQuery, SelectionQuery } from '../models/board-query';
import {
  normalizeBoardCountQuery,
  normalizeBoardQuery,
  normalizeSelectionQuery,
  stringifyWithSortedKeys,
} from './query-normalization.utils';

export const boardQueryCacheKey = (query: BoardQuery): string => {
  return stringifyWithSortedKeys(normalizeBoardQuery(query));
};

export const boardCountCacheKey = (query: BoardCountQuery): string => {
  return stringifyWithSortedKeys(normalizeBoardCountQuery(query));
};

export const getFilterOptionsKey = (query: SelectionQuery): string => {
  return stringifyWithSortedKeys(normalizeSelectionQuery(query));
};
