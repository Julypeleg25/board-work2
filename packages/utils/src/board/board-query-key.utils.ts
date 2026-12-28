import { stringifyWithSortedKeys } from '../common/sorted-json.utils';
import { normalizeEagleSelectionQuery } from '../eagle-selection/eagle-selection.utils';
import type { BoardCountQuery, BoardQuery, EagleSelectionQuery } from '@herd/models';
import { normalizeBoardCountQuery, normalizeBoardQuery } from './board-query.utils';

export const getBoardQueryKey = (query: BoardQuery): string =>
  stringifyWithSortedKeys(normalizeBoardQuery(query));

export const getBoardCountQueryKey = (query: BoardCountQuery): string =>
  stringifyWithSortedKeys(normalizeBoardCountQuery(query));

export const getBoardFilterOptionsQueryKey = (query: EagleSelectionQuery): string =>
  stringifyWithSortedKeys(normalizeEagleSelectionQuery(query));
