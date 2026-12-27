import { createHash } from 'node:crypto';
import {
  type FilterOptions,
  type Selection,
  type SelectionQuery,
  stringifyWithSortedKeys,
} from '@herd/contract';
import type { SharedQuery } from './shared-query';
import type { SharedQueryCounts } from './shared-query-registry.types';

export const countSelectionValues = (selection: Selection): number =>
  Object.values(selection).reduce<number>(
    (valueCount, fieldValue) => valueCount + (Array.isArray(fieldValue) ? fieldValue.length : 0),
    0,
  );

export const countFilterOptions = (filterOptions: FilterOptions): number =>
  Object.values(filterOptions).reduce((optionCount, options) => optionCount + options.length, 0);

export const countQueriesAndListeners = <TQueryResult extends NonNullable<unknown>>(
  queries: ReadonlyMap<string, SharedQuery<TQueryResult>>,
): SharedQueryCounts => {
  let listenerCount = 0;

  for (const query of queries.values()) listenerCount += query.getResultListenerCount();

  return { queryCount: queries.size, listenerCount };
};

export const getQueryKey = (normalizedQuery: SelectionQuery): string =>
  createHash('sha256').update(stringifyWithSortedKeys(normalizedQuery)).digest('base64url');
