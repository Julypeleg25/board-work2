import type { EagleSelection, EagleSelectionQuery } from '@herd/models';
import type { BoardQueryFetchResult } from '../query/board-query.types';
import type { ExpandedPresetSelection } from '../../eagle-selection/preset-selection.types';
import type { SharedQueryOptions } from './shared-query.types';

export interface SharedQueryCounts {
  queryCount: number;
  listenerCount: number;
}

export interface SharedQueryDefinition<TQueryResult> extends Pick<
  SharedQueryOptions<TQueryResult>,
  'queryKind' | 'queryDependencies' | 'countResultItems'
> {
  readonly normalizedQuery: EagleSelectionQuery;
  getDependencyKeys(
    selection: EagleSelection,
    expandedPresetSelection?: ExpandedPresetSelection,
  ): readonly string[];
  fetchResultWithPresets(cancellationSignal: AbortSignal): Promise<BoardQueryFetchResult<TQueryResult>>;
}
