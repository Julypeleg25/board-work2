import { stringifyWithSortedKeys, type SelectionQuery } from '@herd/contract';

export const serializeQuery = (query: SelectionQuery, selectionHash: string): string =>
  stringifyWithSortedKeys({ ...query, selection: selectionHash });
