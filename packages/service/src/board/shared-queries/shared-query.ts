import { Logger } from '@nestjs/common';
import deepEqual from 'fast-deep-equal';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import {
  sharedQueryFetchCountMetric,
  sharedQueryRefreshDurationMetric,
  sharedQueryResultItemCountMetric,
} from '../../common/metrics/metrics';
import { MILLISECONDS_PER_SECOND } from '../../common/time.constants';
import type { QueryDependencies } from '../query/query-dependencies.types';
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
  private invalidationCount = 0;
  private fetchedInvalidationCount = 0;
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

  dispose(): void {
    this.isDisposed = true;
    clearTimeout(this.fetchRetryTimer);
    this.fetchAbortController?.abort();
    this.resultListeners.clear();
    this.options.onDisposed();
  }

  private markInvalidated(): void {
    this.invalidatedAt ??= performance.now();
    this.invalidationCount += 1;
  }

  private removeResultListener(listener: SharedQueryResultListener<TQueryResult>): void {
    if (this.resultListeners.delete(listener) && !this.resultListeners.size) this.dispose();
  }

  private getIsFetchRequired(): boolean {
    return this.latestResult === undefined || this.invalidationCount !== this.fetchedInvalidationCount;
  }

  private fetchIfRequired(): void {
    if (this.isDisposed) return;
    if (this.fetchAbortController || this.fetchRetryTimer) return;
    if (!this.getIsFetchRequired()) return;
    if (!this.context.getIsQueryFetchAllowed()) return;

    void this.fetchAndProcessResult();
  }

  private retryFailedFetchAfterDelay(): void {
    this.fetchRetryTimer = setTimeout(() => {
      this.fetchRetryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

  private async fetchAndProcessResult(): Promise<void> {
    const invalidationCountAtFetchStart = this.invalidationCount;
    const changeNotificationCountAtFetchStart = this.context.queryChangeNotifier.getChangeNotificationCount();
    const abortController = new AbortController();
    this.fetchAbortController = abortController;
    const fetchStartedAt = performance.now();

    try {
      const fetchResult = await this.options.fetchQueryResult(abortController.signal);

      this.fetchedInvalidationCount = invalidationCountAtFetchStart;
      this.onQueryResultFetched(fetchResult, changeNotificationCountAtFetchStart);
    } catch (error) {
      if (abortController.signal.aborted || !this.context.getIsQueryFetchAllowed()) return;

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

  private onQueryResultFetched(
    fetchResult: SharedQueryFetchResult<TQueryResult>,
    changeNotificationCountAtFetchStart: number,
  ): void {
    this.invalidateResultOnNewDependencyKeys(fetchResult.dependencyKeys, changeNotificationCountAtFetchStart);

    const hasResultChanged =
      this.latestResult === undefined || !deepEqual(this.latestResult, fetchResult.queryResult);

    this.recordFetchMetrics(fetchResult.queryResult, hasResultChanged);

    if (!hasResultChanged) return;

    this.latestResult = fetchResult.queryResult;
    for (const listener of this.resultListeners) listener(fetchResult.queryResult);
  }

  private invalidateResultOnNewDependencyKeys(
    dependencyKeys: readonly string[] | undefined,
    changeNotificationCountAtFetchStart: number,
  ): void {
    if (dependencyKeys === undefined) return;

    const hasNewDependencyKeys = this.context.queryChangeNotifier.updateDependencyKeys(this, dependencyKeys);
    const hasChangedDuringFetch =
      this.context.queryChangeNotifier.getChangeNotificationCount() !== changeNotificationCountAtFetchStart;

    if (hasNewDependencyKeys && hasChangedDuringFetch) this.markInvalidated();
  }

  private recordFetchMetrics(queryResult: TQueryResult, hasResultChanged: boolean): void {
    const kind = this.options.queryKind;
    const itemCount = this.options.getResultItemCount?.(queryResult);

    sharedQueryFetchCountMetric.inc({ kind, outcome: hasResultChanged ? 'changed' : 'unchanged' });
    if (itemCount !== undefined) sharedQueryResultItemCountMetric.observe({ kind }, itemCount);

    if (this.invalidatedAt === undefined || this.invalidationCount !== this.fetchedInvalidationCount) return;

    sharedQueryRefreshDurationMetric.observe(
      { kind },
      (performance.now() - this.invalidatedAt) / MILLISECONDS_PER_SECOND,
    );
    this.invalidatedAt = undefined;
  }
}
