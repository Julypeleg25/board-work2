import type { BoardQueryKind } from '../query/board-query.types';
import type { QueryDependencies } from '../query-dependencies/query-dependencies.types';
import type { QueryChangeNotifier } from './query-change-notifier';

export type SharedQueryResultListener<TQueryResult> = (queryResult: TQueryResult) => void;

export interface SharedQueryFetchResult<TQueryResult> {
  readonly queryResult: TQueryResult;
  readonly dependencyKeys: readonly string[];
}

export interface SharedQueryOptions<TQueryResult> {
  readonly queryKind: BoardQueryKind;
  readonly queryKey: string;
  readonly queryDependencies: QueryDependencies;
  fetchQueryResult(cancellationSignal: AbortSignal): Promise<SharedQueryFetchResult<TQueryResult>>;
  getResultItemCount?(queryResult: TQueryResult): number;
  onDisposed(): void;
}

export type SharedQueryChangeNotifier = Pick<
  QueryChangeNotifier,
  'updateDependencyKeys' | 'getProcessedChangeBatchCount'
>;

export interface SharedQueryContext {
  readonly queryChangeNotifier: SharedQueryChangeNotifier;
  getIsQueryFetchAllowed(): boolean;
}
