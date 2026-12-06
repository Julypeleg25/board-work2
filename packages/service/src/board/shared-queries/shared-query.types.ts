import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';
import type { QueryChangeNotifier } from './query-change-notifier';

export type SharedQueryResultListener<TQueryResult> = (queryResult: TQueryResult) => void;

export interface SharedQueryFetchResult<TQueryResult> {
  readonly queryResult: TQueryResult;
  readonly readWalPosition: WalPosition;
  readonly queryWalPosition: WalPosition;
  readonly dependencyKeys?: readonly string[];
}

export interface SharedQueryOptions<TQueryResult> {
  readonly queryDependencies: QueryDependencies;
  fetchQueryResult(
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<TQueryResult>>;
  onDisposed(): void;
}

export interface SharedQueryContext {
  readonly queryChangeNotifier: Pick<QueryChangeNotifier, 'updateDependencyKeys'>;
  isQueryFetchAllowed(): boolean;
  getLastNotifiedWalPosition(): WalPosition | undefined;
  logQueryError(error: unknown): void;
}
