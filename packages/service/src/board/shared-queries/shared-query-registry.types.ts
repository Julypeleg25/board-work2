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
  readonly serializedQuery: string;
  getDependencyKeys(expandedPresetSelection?: ExpandedPresetSelection): readonly string[];
  fetchQueryResult(signal: AbortSignal): Promise<BoardQueryFetchResult<TQueryResult>>;
}
