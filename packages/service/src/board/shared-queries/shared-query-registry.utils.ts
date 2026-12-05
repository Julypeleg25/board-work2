import { stringifyWithSortedKeys, type SelectionQuery } from '@herd/contract';

/** The selection is identified by its hash, so its ID arrays are never serialized again. */
export const serializeQuery = (query: SelectionQuery, selectionHash: string): string =>
  stringifyWithSortedKeys({ ...query, selection: selectionHash });
