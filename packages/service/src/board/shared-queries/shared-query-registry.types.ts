import type { SharedQueryOptions } from './shared-query.types';

export interface SharedQueryCounts {
  queryCount: number;
  listenerCount: number;
}

/** The configuration needed to create a shared query. */
export interface SharedQueryDefinition<TQueryResult> extends Pick<
  SharedQueryOptions<TQueryResult>,
  'queryDependencies' | 'fetchQueryResult'
> {
  /**
   * Registered when the query is created, before its first fetch: the selection keys before preset expansion. A fetch
   * that expands presets replaces them with the keys it returns.
   */
  readonly dependencyKeys: readonly string[];
}
