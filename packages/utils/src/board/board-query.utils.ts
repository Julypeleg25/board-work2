import { normalizeBoardFilters } from '../board-filters/board-filters.utils';
import { normalizeEagleSelectionQuery } from '../eagle-selection/eagle-selection.utils';
import type { BoardCountQuery, BoardQuery } from '@herd/models';

export const normalizeBoardCountQuery = (query: BoardCountQuery): BoardCountQuery => ({
  ...normalizeEagleSelectionQuery(query),
  filters: normalizeBoardFilters(query.filters),
});

export const normalizeBoardQuery = (query: BoardQuery): BoardQuery => ({
  ...normalizeBoardCountQuery(query),
  groupBy: query.groupBy,
  sort: query.sort,
});
