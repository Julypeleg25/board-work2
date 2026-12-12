import type { DatabaseQueryFetchResult } from '../../database/database-query-fetcher/database-query-fetcher.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { BoardQueryKind } from '../query/board-query.types';
import type { QueryDependencies } from '../query/query-dependencies.types';
import type { QueryChangeNotifier } from './query-change-notifier';

export type SharedQueryResultListener<TQueryResult> = (queryResult: TQueryResult) => void;

export interface SharedQueryFetchResult<TQueryResult> extends DatabaseQueryFetchResult<TQueryResult> {
  readonly dependencyKeys?: readonly string[];
}

export interface SharedQueryOptions<TQueryResult> {
  readonly queryKind: BoardQueryKind;
  readonly queryKey: string;
  readonly queryDependencies: QueryDependencies;
  fetchQueryResult(
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<TQueryResult>>;
  getResultItemCount?(queryResult: TQueryResult): number;
  onDisposed(): void;
}

export interface SharedQueryContext {
  readonly queryChangeNotifier: Pick<QueryChangeNotifier, 'updateDependencyKeys'>;
  isQueryFetchAllowed(): boolean;
  getLastNotifiedWalPosition(): WalPosition | undefined;
}
