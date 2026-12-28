import { SortDirection, SortOption, type BoardSort } from '@herd/models';

export const GRAPHQL_PATH = '/graphql';

export const WEBSOCKET_CLOSE_TIMEOUT_MS = 5_000;

export const DEFAULT_SORT: BoardSort = {
  field: SortOption.EAGLE_ID,
  direction: SortDirection.ASC,
};
