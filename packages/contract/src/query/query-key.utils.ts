import type { BoardCountQuery, BoardQuery, SelectionQuery } from '../models/board-query';
import {
  normalizeBoardCountQuery,
  normalizeBoardQuery,
  normalizeSelectionQuery,
  stringifyWithSortedKeys,
} from './query-normalization.utils';

/** A stable string for a normalized query; equal queries produce equal cache keys. */
export const boardQueryCacheKey = (query: BoardQuery): string => {
  return stringifyWithSortedKeys(normalizeBoardQuery(query));
};

/** A stable string for a count query: boards that differ only in sort or grouping share it. */
export const boardCountCacheKey = (query: BoardCountQuery): string => {
  return stringifyWithSortedKeys(normalizeBoardCountQuery(query));
};

/**
 * The identity of a selection's filter options: the client keys its result and its subscription by it. Only the
 * herdEnvironment and the normalized selection take part, so boards that differ in filters, grouping or sort share it.
 */
export const getFilterOptionsKey = (query: SelectionQuery): string => {
  return stringifyWithSortedKeys(normalizeSelectionQuery(query));
};
