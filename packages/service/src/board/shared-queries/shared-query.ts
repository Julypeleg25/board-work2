import deepEqual from 'fast-deep-equal';
import { getRequiredWalPosition, hasReachedWalPosition } from '../../database/wal/wal-position.utils';
import type { WalPosition } from '../../database/wal/wal-position.types';
import type { QueryDependencies } from '../query/query-dependencies.types';
import type { ChangeNotifiedQuery } from './query-change-notifier.types';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../database/database-query-fetcher/database-query-fetcher.constants';
import type {
  SharedQueryContext,
  SharedQueryFetchResult,
  SharedQueryOptions,
  SharedQueryResultListener,
} from './shared-query.types';

export class SharedQuery<TQueryResult extends NonNullable<unknown>> implements ChangeNotifiedQuery {
  private readonly resultListeners = new Set<SharedQueryResultListener<TQueryResult>>();
  private latestResult?: TQueryResult;
  private requiredWalPosition?: WalPosition;
  private lastFetchedQueryWalPosition?: WalPosition;
  private fetchAbortController?: AbortController;
  private fetchRetryTimer?: NodeJS.Timeout;
  private isDisposed = false;

  constructor(
    private readonly options: SharedQueryOptions<TQueryResult>,
    private readonly context: SharedQueryContext,
  ) {}

  get queryDependencies(): QueryDependencies {
    return this.options.queryDependencies;
  }

  get resultListenerCount(): number {
    return this.resultListeners.size;
  }

  private get isFetchRequired(): boolean {
    return this.latestResult === undefined || this.requiredWalPosition !== undefined;
  }

  addResultListener(listener: SharedQueryResultListener<TQueryResult>): () => void {
    this.resultListeners.add(listener);

    try {
      if (this.latestResult !== undefined) {
        listener(this.latestResult);
      }
    } catch (error) {
      this.removeResultListener(listener);
      throw error;
    }

    this.fetchIfRequired();

    return () => this.removeResultListener(listener);
  }

  invalidate(requiredWalPosition: WalPosition): void {
    this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, requiredWalPosition);
    this.fetchIfRequired();
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  dispose(): void {
    if (this.isDisposed) return;

    this.isDisposed = true;
    clearTimeout(this.fetchRetryTimer);
    this.fetchRetryTimer = undefined;
    this.fetchAbortController?.abort();
    this.resultListeners.clear();
    this.latestResult = undefined;
    this.options.onDisposed();
  }

  private removeResultListener(listener: SharedQueryResultListener<TQueryResult>): void {
    if (this.resultListeners.delete(listener) && !this.resultListeners.size) this.dispose();
  }

  private fetchIfRequired(): void {
    if (this.isDisposed || this.fetchAbortController || this.fetchRetryTimer || !this.isFetchRequired) return;
    if (!this.context.isQueryFetchAllowed()) return;

    this.fetchAndProcessResult().catch((error) => this.context.logQueryError(error));
  }

  private retryFailedFetchAfterDelay(): void {
    this.fetchRetryTimer = setTimeout(() => {
      this.fetchRetryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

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
      if (abortController.signal.aborted || !this.context.isQueryFetchAllowed()) return;

      this.retryFailedFetchAfterDelay();
      this.context.logQueryError(error);
    } finally {
      this.fetchAbortController = undefined;
      this.fetchIfRequired();
    }
  }

  private onQueryResultFetched(fetchResult: SharedQueryFetchResult<TQueryResult>): void {
    if (
      fetchResult.dependencyKeys &&
      this.context.queryChangeNotifier.updateDependencyKeys(this, fetchResult.dependencyKeys)
    ) {
      const lastNotifiedWalPosition = this.context.getLastNotifiedWalPosition();

      if (lastNotifiedWalPosition) {
        this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, lastNotifiedWalPosition);
      }
    }
    const hasResultChanged =
      this.latestResult === undefined || !deepEqual(this.latestResult, fetchResult.queryResult);
    if (hasReachedWalPosition(fetchResult.readWalPosition, this.requiredWalPosition)) {
      this.requiredWalPosition = undefined;
    }

    this.lastFetchedQueryWalPosition = fetchResult.queryWalPosition;

    if (!hasResultChanged) return;

    this.latestResult = fetchResult.queryResult;
    this.notifyResultListeners(fetchResult.queryResult);
  }

  private notifyResultListeners(queryResult: TQueryResult): void {
    for (const listener of this.resultListeners) {
      try {
        listener(queryResult);
      } catch (error) {
        this.removeResultListener(listener);
        this.context.logQueryError(error);
      }
    }
  }
}
