import type { SelectionQuery } from '@herd/contract';
import type { BoardQueryFetchResult, ExpandedPresetSelection } from '../query/board-query.types';
import type { SharedQueryOptions } from './shared-query.types';

export interface SharedQueryCounts {
  queryCount: number;
  listenerCount: number;
}

export interface SharedQueryDefinition<TQueryResult> extends Pick<
  SharedQueryOptions<TQueryResult>,
  'queryKind' | 'queryDependencies' | 'getResultItemCount'
> {
  readonly normalizedQuery: SelectionQuery;
  getDependencyKeys(expandedPresetSelection?: ExpandedPresetSelection): readonly string[];
  fetchQueryResult(cancellationSignal: AbortSignal): Promise<BoardQueryFetchResult<TQueryResult>>;
}
