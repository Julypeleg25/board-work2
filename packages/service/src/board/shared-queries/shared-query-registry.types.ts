import type { SharedQueryOptions } from './shared-query.types';

export interface SharedQueryCounts {
  queryCount: number;
  listenerCount: number;
}

export interface SharedQueryDefinition<TQueryResult> extends Pick<
  SharedQueryOptions<TQueryResult>,
  'queryDependencies' | 'fetchQueryResult' | 'getResultItemCount'
> {
  readonly dependencyKeys: readonly string[];
}
