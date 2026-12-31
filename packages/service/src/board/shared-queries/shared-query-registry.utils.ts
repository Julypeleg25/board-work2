import { createHash } from 'node:crypto';
import { type BoardFilterOptions, type EagleSelectionQuery } from '@herd/models';
import { stringifyWithSortedKeys } from '@herd/utils';
import type { SharedQuery } from './shared-query';
import type { SharedQueryCounts } from './shared-query-registry.types';

export const countFilterOptions = (filterOptions: BoardFilterOptions): number =>
  Object.values(filterOptions).reduce((optionCount, options) => optionCount + options.length, 0);

export const countQueriesAndListeners = <TQueryResult extends NonNullable<unknown>>(
  queries: ReadonlyMap<string, SharedQuery<TQueryResult>>,
): SharedQueryCounts => {
  let listenerCount = 0;

  for (const query of queries.values()) listenerCount += query.getResultListenerCount();

  return { queryCount: queries.size, listenerCount };
};

export const getQueryKey = (normalizedQuery: EagleSelectionQuery): string =>
  createHash('sha256').update(stringifyWithSortedKeys(normalizedQuery)).digest('base64url');
