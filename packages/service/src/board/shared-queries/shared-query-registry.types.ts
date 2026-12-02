import type { SharedQueryOptions } from './shared-query.types';

/** Live board results, closed-board counts and open filter panels' options. */
export type SharedQueryKind = 'board' | 'count' | 'filter_options';

export interface SharedQueryCounts {
  queries: number;
  listeners: number;
}

/** What the registry needs to create a new shared query; built only when no equal query exists. */
export type SharedQueryRequest<QueryResult> = Pick<
  SharedQueryOptions<QueryResult>,
  'queryDependencies' | 'fetchQueryResult'
>;
