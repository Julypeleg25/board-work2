import { Logger } from '@nestjs/common';
import deepEqual from 'fast-deep-equal';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  sharedQueryFetchCountMetric,
  sharedQueryRefreshDurationMetric,
  sharedQueryResultItemCountMetric,
} from '../../common/metrics/metrics';
import type { QueryDependencies } from '../query-dependencies/query-dependencies.types';
import type { ChangeNotifiedQuery } from './query-change-notifier.types';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../common/fetch-retry.constants';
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
  private isInvalidated = false;
  private fetchAbortController?: AbortController;
  private fetchRetryTimer?: NodeJS.Timeout;
  private invalidatedAt?: number;
  private isDisposed = false;

  constructor(
    private readonly options: SharedQueryOptions<TQueryResult>,
    private readonly context: SharedQueryContext,
  ) {
    this.context.queryChangeNotifier.registerQuery(this, options.initialDependencyKeys);
  }

  get queryDependencies(): QueryDependencies {
    return this.options.queryDependencies;
  }

  getResultListenerCount(): number {
    return this.resultListeners.size;
  }

  addResultListener(listener: SharedQueryResultListener<TQueryResult>): () => void {
    this.resultListeners.add(listener);

    if (this.latestResult !== undefined) listener(this.latestResult);

    this.fetchIfRequired();

    return () => this.removeResultListener(listener);
  }

  invalidate(): void {
    this.markInvalidated();
    this.fetchIfRequired();
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  private markInvalidated(): void {
    this.invalidatedAt ??= performance.now();
    this.isInvalidated = true;
  }

  private dispose(): void {
    this.isDisposed = true;
    clearTimeout(this.fetchRetryTimer);
    this.fetchAbortController?.abort();
    this.context.queryChangeNotifier.unregisterQuery(this);
    this.options.onDisposed();
  }

  private removeResultListener(listener: SharedQueryResultListener<TQueryResult>): void {
    this.resultListeners.delete(listener);

    if (!this.resultListeners.size) this.dispose();
  }

  private getIsFetchRequired(): boolean {
    return this.latestResult === undefined || this.isInvalidated;
  }

  private fetchIfRequired(): void {
    if (this.isDisposed) return;
    if (this.fetchAbortController || this.fetchRetryTimer) return;
    if (!this.getIsFetchRequired()) return;
    if (!this.context.getIsQueryFetchAllowed()) return;

    void this.fetchResultAndNotifyListeners();
  }

  private retryFailedFetchAfterDelay(): void {
    this.fetchRetryTimer = setTimeout(() => {
      this.fetchRetryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

  private async fetchResultAndNotifyListeners(): Promise<void> {
    const receivedChangeCountBeforeFetch = this.context.queryChangeNotifier.getReceivedChangeCount();
    const fetchStartedAt = performance.now();
    this.fetchAbortController = new AbortController();
    this.isInvalidated = false;

    try {
      const fetchResult = await this.options.fetchQueryResult(this.fetchAbortController.signal);

      this.onQueryResultFetched(fetchResult, receivedChangeCountBeforeFetch);
    } catch (error) {
      this.onQueryFetchFailed(error, fetchStartedAt);
    } finally {
      this.fetchAbortController = undefined;
      this.fetchIfRequired();
    }
  }

  private onQueryFetchFailed(error: unknown, fetchStartedAt: number): void {
    this.isInvalidated = true;

    if (this.isDisposed) return;
    if (!this.context.getIsQueryFetchAllowed()) return;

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
  }

  private onQueryResultFetched(
    fetchResult: SharedQueryFetchResult<TQueryResult>,
    receivedChangeCountBeforeFetch: number,
  ): void {
    this.invalidateResultOnNewDependencyKeys(fetchResult.dependencyKeys, receivedChangeCountBeforeFetch);

    const hasResultChanged =
      this.latestResult === undefined || !deepEqual(this.latestResult, fetchResult.queryResult);

    this.recordFetchMetrics(fetchResult.queryResult, hasResultChanged);

    if (!hasResultChanged) return;

    this.latestResult = fetchResult.queryResult;
    for (const listener of this.resultListeners) listener(fetchResult.queryResult);
  }

  private invalidateResultOnNewDependencyKeys(
    dependencyKeys: readonly string[],
    receivedChangeCountBeforeFetch: number,
  ): void {
    const hasNewDependencyKeys = this.context.queryChangeNotifier.updateDependencyKeys(this, dependencyKeys);
    const hasChangedDuringFetch =
      this.context.queryChangeNotifier.getReceivedChangeCount() !== receivedChangeCountBeforeFetch;

    if (hasNewDependencyKeys && hasChangedDuringFetch) this.markInvalidated();
  }

  private recordFetchMetrics(queryResult: TQueryResult, hasResultChanged: boolean): void {
    const kind = this.options.queryKind;
    const itemCount = this.options.countResultItems?.(queryResult);

    sharedQueryFetchCountMetric.inc({ kind, outcome: hasResultChanged ? 'changed' : 'unchanged' });
    if (itemCount !== undefined) sharedQueryResultItemCountMetric.observe({ kind }, itemCount);

    if (this.invalidatedAt === undefined || this.isInvalidated) return;

    sharedQueryRefreshDurationMetric.observe({ kind }, (performance.now() - this.invalidatedAt) / 1_000);
    this.invalidatedAt = undefined;
  }
}
