import type { ChangeEvent } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';
import type { QueryChangeNotifier } from './query-change-notifier';

/**
 * Receives the saved complete result when it joins, then each changed complete result; it must not modify them.
 * One query fetches at a time and drops a fetch aborted by disposal, so results arrive in fetch order.
 */
export type SharedQueryResultListener<QueryResult> = (queryResult: QueryResult) => void;

/** One read-database fetch of a shared query, from one snapshot. */
export interface SharedQueryFetchResult<QueryResult> {
  /** Never `undefined`; owned by the shared query once returned and never modified afterwards. */
  readonly queryResult: QueryResult;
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

/** What makes one shared query distinct from the others. */
export interface SharedQueryOptions<QueryResult> {
  readonly queryDependencies: QueryDependencies;
  fetchQueryResult(
    requiredWalPosition: WalPosition | undefined,
    signal: AbortSignal,
  ): Promise<SharedQueryFetchResult<QueryResult>>;
  /**
   * Called on every invalidation, before the fetch it leads to, with the changes that caused it; without changes
   * anything may have changed. Incrementally maintained boards use it to read only what changed.
   */
  onInvalidated?(changes: readonly ChangeEvent[] | undefined): void;
  /**
   * Whether work noted by `onInvalidated` still waits for a fetch. A fetch takes the noted work when it starts, but
   * may read a snapshot that includes later changes too; their work was noted after the fetch took its own, and
   * the query would otherwise consider them fetched.
   */
  hasPendingWork?(): boolean;
  /** Called once, after the query released its dependency keys and saved result. */
  onDisposed(): void;
}

/** What every shared query of the registry uses. */
export interface SharedQueryContext {
  readonly queryChangeNotifier: QueryChangeNotifier;
  /** False while the change monitor is behind or unavailable, or the service is stopping. */
  canFetchQueryResult(): boolean;
  /** The WAL requirement for the monitor's baseline and changes sent to listeners. */
  getLastNotifiedWalPosition(): WalPosition | undefined;
  /** Logs a failed fetch or a failed result listener; it never throws. */
  logQueryError(error: unknown): void;
}
