import { SortDirection, SortOption, type BoardSort } from '@herd/models';

export const GRAPHQL_PATH = '/graphql';

export const DEFAULT_SORT: BoardSort = {
  field: SortOption.EAGLE_ID,
  direction: SortDirection.ASC,
};

export const TRY_AGAIN_LATER_CLOSE_CODE = 1013;
