import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';
import type { QueryChangeNotifier } from './query-change-notifier';

/** Receives the latest complete result on subscription and after each changed result. */
export type SharedQueryResultListener<TQueryResult> = (queryResult: TQueryResult) => void;

/** One read-database fetch of a shared query, from one snapshot. */
export interface SharedQueryFetchResult<TQueryResult> {
  /** Never `undefined`; owned by the shared query once returned and never modified afterwards. */
  readonly queryResult: TQueryResult;
  /** The snapshot certainly includes every change up to this position. */
  readonly readWalPosition: WalPosition;
  /** The snapshot includes no change after this position; later fetches must include at least this much. */
  readonly queryWalPosition: WalPosition;
  /**
   * The complete replacement for the query's registered keys: the selection keys after preset expansion inside the
   * fetch's snapshot. Absent when the registered keys cannot have changed.
   */
  readonly dependencyKeys?: readonly string[];
}

/** Configuration and callbacks for one individual shared query. */
export interface SharedQueryOptions<TQueryResult> {
  readonly queryDependencies: QueryDependencies;
  fetchQueryResult(
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<TQueryResult>>;
  /** Called once, after the query released its latest result; the registry unregisters its dependency keys here. */
  onDisposed(): void;
}

/** What every shared query of the registry uses. */
export interface SharedQueryContext {
  readonly queryChangeNotifier: Pick<QueryChangeNotifier, 'updateDependencyKeys'>;
  /** False while the change monitor is behind or unavailable, or the service is stopping. */
  isQueryFetchAllowed(): boolean;
  /** The WAL requirement for the monitor's baseline and changes sent to listeners. */
  getLastNotifiedWalPosition(): WalPosition | undefined;
  /** Logs a failed fetch or a failed result listener; it never throws. */
  logQueryError(error: unknown): void;
}
