import equal from 'fast-deep-equal';
import { getRequiredWalPosition, hasReachedWalPosition } from '../../database/wal/wal-position.utils';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';
import type { QueryChangeListener } from './query-change-notifier.types';
import { FETCH_RETRY_DELAY_MS } from '../../database/database-query-fetcher/database-query-fetcher.constants';
import type {
  SharedQueryContext,
  SharedQueryFetchResult,
  SharedQueryOptions,
  SharedQueryResultListener,
} from './shared-query.types';

/**
 * One result and one database fetch shared by every result listener of the same board, count or filter-options
 * query. A matching database change, or recovery from missed changes, raises the WAL position its next fetch must
 * include, then a fetch starts at once unless one is running or a retry is waiting. A failed fetch is retried after FETCH_RETRY_DELAY_MS.
 * The query is disposed as soon as its last result listener leaves.
 */
export class SharedQuery<QueryResult> implements QueryChangeListener {
  private readonly resultListeners = new Set<SharedQueryResultListener<QueryResult>>();
  /** The latest changed result. */
  private savedResult?: QueryResult;
  /** Pending invalidation: the next fetch must include at least this position. */
  private requiredWalPosition?: WalPosition;
  /** The newest change the last successful fetch may show; later fetches must not go back before it. */
  private lastFetchedQueryWalPosition?: WalPosition;
  /** Set from the start of a fetch until its database work has settled, also after cancellation. */
  private fetchAbortController?: AbortController;
  /** Set while a failed fetch waits for its retry; changes meanwhile only raise the requirements. */
  private retryTimer?: NodeJS.Timeout;
  private isDisposed = false;

  constructor(
    private readonly options: SharedQueryOptions<QueryResult>,
    private readonly context: SharedQueryContext,
  ) {}

  get queryDependencies(): QueryDependencies {
    return this.options.queryDependencies;
  }

  get resultListenerCount(): number {
    return this.resultListeners.size;
  }

  // A count of zero is a saved result, so absence is checked explicitly.
  private get isFetchRequired(): boolean {
    return (
      this.savedResult === undefined ||
      this.requiredWalPosition !== undefined ||
      this.options.hasPendingWork?.() === true
    );
  }

  addResultListener(listener: SharedQueryResultListener<QueryResult>): () => void {
    this.resultListeners.add(listener);

    try {
      if (this.savedResult !== undefined) {
        listener(this.savedResult);
      }
    } catch (error) {
      this.removeResultListener(listener);
      throw error;
    }

    this.fetchIfRequired();

    return () => this.removeResultListener(listener);
  }

  /** Records a position the next fetch must include, then fetches if possible; the saved result is kept. */
  invalidate(requiredWalPosition: WalPosition, changes?: readonly ChangeEvent[]): void {
    this.options.onInvalidated?.(changes);
    this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, requiredWalPosition);
    this.fetchIfRequired();
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  /**
   * Requests cancellation of the current fetch and releases everything the query holds; the fetch's database work may
   * settle later. The registry forgets the query through `onDisposed`.
   */
  dispose(): void {
    if (this.isDisposed) return;

    this.isDisposed = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.fetchAbortController?.abort();
    this.resultListeners.clear();
    this.context.queryChangeNotifier.unregisterQuery(this);
    this.savedResult = undefined;
    this.options.onDisposed();
  }

  private removeResultListener(listener: SharedQueryResultListener<QueryResult>): void {
    if (this.resultListeners.delete(listener) && !this.resultListeners.size) this.dispose();
  }

  /** Starts a fetch at once when one is required and none is running or waiting for its retry. */
  private fetchIfRequired(): void {
    if (this.isDisposed || this.fetchAbortController || this.retryTimer || !this.isFetchRequired) return;
    // The resume notification calls this again once fetching is possible.
    if (!this.context.canFetchQueryResult()) return;

    // Fetch errors are handled inside; this logs an error escaping that handling.
    this.fetchAndProcessResult().catch((error) => this.context.logQueryError(error));
  }

  /** The retry uses the requirements current when it runs. */
  private retryFailedFetchAfterDelay(): void {
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.fetchIfRequired();
    }, FETCH_RETRY_DELAY_MS);
  }

  /**
   * Assigns the fetch controller before its first await, so no second fetch starts meanwhile. A fetch aborted by
   * disposal neither logs nor retries.
   */
  private async fetchAndProcessResult(): Promise<void> {
    if (this.lastFetchedQueryWalPosition) {
      this.requiredWalPosition = getRequiredWalPosition(
        this.requiredWalPosition,
        this.lastFetchedQueryWalPosition,
      );
    }

    const abortController = new AbortController();
    this.fetchAbortController = abortController;

    try {
      const fetchResult = await this.options.fetchQueryResult(
        this.requiredWalPosition,
        abortController.signal,
      );

      if (!abortController.signal.aborted) this.onQueryResultFetched(fetchResult);
    } catch (error) {
      if (abortController.signal.aborted) return;

      this.retryFailedFetchAfterDelay();
      this.context.logQueryError(error);
    } finally {
      this.fetchAbortController = undefined;
      // Runs from a settled promise, never synchronously inside the previous fetch call.
      this.fetchIfRequired();
    }
  }

  /** Updates the dependency keys and WAL requirements, then saves and sends the result if it changed. */
  private onQueryResultFetched(fetchResult: SharedQueryFetchResult<QueryResult>): void {
    // Only preset expansion returns keys. Changes matching new keys may have been sent during the fetch, before those
    // keys were registered.
    if (
      fetchResult.dependencyKeys &&
      this.context.queryChangeNotifier.updateDependencyKeys(this, fetchResult.dependencyKeys)
    ) {
      const lastNotifiedWalPosition = this.context.getLastNotifiedWalPosition();

      if (lastNotifiedWalPosition) {
        // Changes carrying the new keys were not routed to this query: nothing names what they changed.
        this.options.onInvalidated?.(undefined);
        this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, lastNotifiedWalPosition);
      }
    }
    const hasResultChanged =
      this.savedResult === undefined || !equal(this.savedResult, fetchResult.queryResult);
    // The fetch included every change required when it started; later changes may postdate its snapshot.
    if (hasReachedWalPosition(fetchResult.readWalPosition, this.requiredWalPosition)) {
      this.requiredWalPosition = undefined;
    }

    this.lastFetchedQueryWalPosition = fetchResult.queryWalPosition;

    if (!hasResultChanged) return;

    this.savedResult = fetchResult.queryResult;
    this.notifyResultListeners(fetchResult.queryResult);
  }

  /**
   * Iterates the live listener set: a listener removed during notification is skipped, and disposal clears the set,
   * which ends the loop. No listener is added synchronously during notification (listeners only store the result).
   */
  private notifyResultListeners(queryResult: QueryResult): void {
    for (const listener of this.resultListeners) {
      try {
        listener(queryResult);
      } catch (error) {
        // A failed listener is never called again; closing its subscription is the listener's own responsibility.
        this.removeResultListener(listener);
        this.context.logQueryError(error);
      }
    }
  }
}
