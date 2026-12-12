import { Logger } from '@nestjs/common';
import deepEqual from 'fast-deep-equal';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  sharedQueryFetchCountMetric,
  sharedQueryRefreshDurationMetric,
  sharedQueryResultItemCountMetric,
} from '../../common/metrics/metrics';
import { MILLISECONDS_PER_SECOND } from '../../common/time.constants';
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

const logger = new Logger('SharedQuery');

export class SharedQuery<TQueryResult extends NonNullable<unknown>> implements ChangeNotifiedQuery {
  private readonly resultListeners = new Set<SharedQueryResultListener<TQueryResult>>();
  private latestResult?: TQueryResult;
  private requiredWalPosition?: WalPosition;
  private lastFetchedQueryWalPosition?: WalPosition;
  private fetchAbortController?: AbortController;
  private fetchRetryTimer?: NodeJS.Timeout;
  private invalidatedAt?: number;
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

    if (this.latestResult !== undefined) listener(this.latestResult);

    this.fetchIfRequired();

    return () => this.removeResultListener(listener);
  }

  invalidate(requiredWalPosition: WalPosition): void {
    this.invalidatedAt ??= performance.now();
    this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, requiredWalPosition);
    this.fetchIfRequired();
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  dispose(): void {
    this.isDisposed = true;
    clearTimeout(this.fetchRetryTimer);
    this.fetchAbortController?.abort();
    this.resultListeners.clear();
    this.options.onDisposed();
  }

  private removeResultListener(listener: SharedQueryResultListener<TQueryResult>): void {
    if (this.resultListeners.delete(listener) && !this.resultListeners.size) this.dispose();
  }

  private fetchIfRequired(): void {
    if (this.isDisposed || this.fetchAbortController || this.fetchRetryTimer || !this.isFetchRequired) return;
    if (!this.context.isQueryFetchAllowed()) return;

    void this.fetchAndProcessResult();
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
    const fetchStartedAt = performance.now();

    try {
      const fetchResult = await this.options.fetchQueryResult(
        this.requiredWalPosition,
        abortController.signal,
      );

      this.onQueryResultFetched(fetchResult);
    } catch (error) {
      if (abortController.signal.aborted || !this.context.isQueryFetchAllowed()) return;

      this.retryFailedFetchAfterDelay();
      logger.warn({
        message: 'Shared query fetch failed',
        queryKind: this.options.queryKind,
        queryKey: this.options.queryKey,
        listenerCount: this.resultListeners.size,
        durationMs: Math.round(performance.now() - fetchStartedAt),
        retryDelayMs: FAILED_FETCH_RETRY_DELAY_MS,
        error: getErrorInfo(error),
      });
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
      this.requiredWalPosition = getRequiredWalPosition(
        this.requiredWalPosition,
        this.context.getLastNotifiedWalPosition()!,
      );
    }
    const hasResultChanged =
      this.latestResult === undefined || !deepEqual(this.latestResult, fetchResult.queryResult);
    let refreshDurationSeconds: number | undefined;

    if (hasReachedWalPosition(fetchResult.readWalPosition, this.requiredWalPosition)) {
      this.requiredWalPosition = undefined;
      refreshDurationSeconds =
        this.invalidatedAt === undefined
          ? undefined
          : (performance.now() - this.invalidatedAt) / MILLISECONDS_PER_SECOND;
      this.invalidatedAt = undefined;
    }

    this.lastFetchedQueryWalPosition = fetchResult.queryWalPosition;

    const kind = this.options.queryKind;
    const itemCount = this.options.getResultItemCount?.(fetchResult.queryResult);

    sharedQueryFetchCountMetric.inc({ kind, outcome: hasResultChanged ? 'changed' : 'unchanged' });
    if (itemCount !== undefined) sharedQueryResultItemCountMetric.observe({ kind }, itemCount);
    if (refreshDurationSeconds !== undefined) {
      sharedQueryRefreshDurationMetric.observe({ kind }, refreshDurationSeconds);
    }

    if (!hasResultChanged) return;

    this.latestResult = fetchResult.queryResult;
    for (const listener of this.resultListeners) listener(fetchResult.queryResult);
  }
}
