import type { Action } from '@ngrx/store';
import type { EagleView } from './eagle-views.constants';
import type {
  EagleViewChange,
  EagleViewData,
  EagleViewRef,
  EntityVersionViewSubscriptionRequest,
} from '../models/eagle-views';
import type { EntityVersionSubscriptionApi, FetchedViews } from './eagle-version-subscriptions.types';
import type { MissingEagleViewsState } from './missing-eagle-views.state';
import { HerdGraphQLError } from '../transport/herd-socket';
import { isDefiniteWatchRejection, shouldRetryRequest } from '../subscriptions/retry-policy';
import { MAX_RETRY_DELAY_MS } from '../subscriptions/retry-defaults';
import { EagleViewsActions, type EagleViewsState } from './eagle-views.state';
import { changedCachedEagleIds, getCachedEagleView } from './eagle-view-cache';
import type { RequiredEagleViews } from './eagle-viewports.state';

const FETCH_RETRY_DELAY_MS = 1000;
const WATCH_RETRY_BASE_MS = 200;

/** Reconciles viewport ownership with confirmed watches. NgRx owns documents and missing indicators. */
export class EagleVersionSubscriptionSync {
  private requiredEagleViews: RequiredEagleViews = new Map();
  private cachedEagleViews?: EagleViewsState;
  private missingEagleViews: Readonly<MissingEagleViewsState> = {};
  private readonly acknowledgedEagleViews = new Map<string, EagleViewRef>();
  /** Outstanding IDs and whether their response is still current. Transport owns request sharing and concurrency. */
  private readonly pendingEagleViewFetches = new Map<EagleView, Map<string, boolean>>();
  private readonly failedFetchRetryTimes = new Map<string, number>();
  private streamSession?: AbortController;
  private isDisposed = false;
  private hasFatalFailure = false;
  private watchMutationPending = false;
  private watchMutationFailures = 0;
  private watchMutationRetryAt = 0;
  private synchronizationTimer?: ReturnType<typeof setTimeout>;
  private nextSynchronizationAt = Infinity;

  constructor(
    private readonly api: EntityVersionSubscriptionApi,
    private readonly dispatch: (action: Action) => void,
  ) {}

  update(
    requiredEagleViews: RequiredEagleViews,
    cachedEagleViews: EagleViewsState,
    missingEagleViews: Readonly<MissingEagleViewsState>,
  ): void {
    if (this.isDisposed) return;
    const viewportMembershipChanged = requiredEagleViews !== this.requiredEagleViews;
    let synchronizationNeeded =
      viewportMembershipChanged || missingEagleViews !== this.missingEagleViews || !this.cachedEagleViews;
    if (viewportMembershipChanged) {
      for (const [rendererView, previousEagleIds] of this.requiredEagleViews) {
        const releasedEagleIds: string[] = [];
        for (const eagleId of previousEagleIds) {
          if (requiredEagleViews.get(rendererView)?.has(eagleId)) continue;
          const pendingFetches = this.pendingEagleViewFetches.get(rendererView);
          if (pendingFetches?.has(eagleId)) pendingFetches.set(eagleId, false);
          this.failedFetchRetryTimes.delete(eagleViewKey(rendererView, eagleId));
          releasedEagleIds.push(eagleId);
        }
        if (releasedEagleIds.length)
          this.dispatch(EagleViewsActions.viewsReleased({ view: rendererView, eagleIds: releasedEagleIds }));
      }
    }
    if (!synchronizationNeeded && this.cachedEagleViews && cachedEagleViews !== this.cachedEagleViews) {
      for (const [rendererView, requiredEagleIds] of requiredEagleViews) {
        for (const eagleId of changedCachedEagleIds(
          this.cachedEagleViews[rendererView],
          cachedEagleViews[rendererView],
        )) {
          if (requiredEagleIds.has(eagleId)) {
            synchronizationNeeded = true;
            break;
          }
        }
        if (synchronizationNeeded) break;
      }
    }
    this.requiredEagleViews = requiredEagleViews;
    this.cachedEagleViews = cachedEagleViews;
    this.missingEagleViews = missingEagleViews;
    if (synchronizationNeeded) this.scheduleSynchronization();
  }

  changesReceived(changes: readonly EagleViewChange[]): void {
    if (this.isDisposed || !this.streamSession || this.streamSession.signal.aborted) return;
    const requiredViewChanges = changes.filter(({ view, eagleId }) =>
      this.requiredEagleViews.get(view)?.has(eagleId),
    );
    if (!requiredViewChanges.length) return;
    for (const { view, eagleId } of requiredViewChanges) {
      const pendingFetches = this.pendingEagleViewFetches.get(view);
      if (pendingFetches?.has(eagleId)) pendingFetches.set(eagleId, false);
      this.failedFetchRetryTimes.delete(eagleViewKey(view, eagleId));
    }
    this.dispatch(EagleViewsActions.changesReceived({ changes: requiredViewChanges }));
    this.scheduleSynchronization();
  }

  streamOpened(): void {
    if (this.isDisposed || (this.streamSession && !this.streamSession.signal.aborted)) return;
    this.streamSession = new AbortController();
    this.scheduleSynchronization();
  }

  streamClosed(): void {
    if (!this.streamSession || this.streamSession.signal.aborted) return;
    this.streamSession.abort();
    clearTimeout(this.synchronizationTimer);
    this.synchronizationTimer = undefined;
    this.nextSynchronizationAt = Infinity;
    this.acknowledgedEagleViews.clear();
    this.pendingEagleViewFetches.clear();
    this.failedFetchRetryTimes.clear();
    this.watchMutationPending = false;
    this.watchMutationRetryAt = 0;
    this.watchMutationFailures = 0;
    this.dispatch(EagleViewsActions.allMarkedStale());
  }

  dispose(): void {
    this.streamClosed();
    this.isDisposed = true;
    this.requiredEagleViews = new Map();
    this.cachedEagleViews = undefined;
    this.missingEagleViews = {};
  }

  private synchronizeEagleViews(): void {
    const streamSession = this.streamSession;
    const cachedEagleViews = this.cachedEagleViews;
    if (
      this.isDisposed ||
      this.hasFatalFailure ||
      !streamSession ||
      streamSession.signal.aborted ||
      !cachedEagleViews
    )
      return;
    const currentTime = Date.now();
    const viewsToUnwatch: EagleViewRef[] = [];
    for (const subscribedView of this.acknowledgedEagleViews.values()) {
      if (this.requiredEagleViews.get(subscribedView.view)?.has(subscribedView.eagleId)) continue;
      // Add another renderer's ownership before releasing the last confirmed owner of its shared watch.
      let isAwaitingReplacementView = false;
      for (const [rendererView, requiredEagleIds] of this.requiredEagleViews) {
        if (!requiredEagleIds.has(subscribedView.eagleId)) continue;
        isAwaitingReplacementView = true;
        if (this.acknowledgedEagleViews.has(eagleViewKey(rendererView, subscribedView.eagleId))) {
          isAwaitingReplacementView = false;
          break;
        }
      }
      if (!isAwaitingReplacementView) viewsToUnwatch.push(subscribedView);
    }
    const viewsToWatch: EntityVersionViewSubscriptionRequest[] = [];
    let nextRetryTime = Infinity;
    for (const [rendererView, requiredEagleIds] of this.requiredEagleViews) {
      const eagleIdsToFetch: string[] = [];
      for (const eagleId of requiredEagleIds) {
        const viewKey = eagleViewKey(rendererView, eagleId);
        const cachedView = getCachedEagleView(cachedEagleViews[rendererView], eagleId);
        const isMissing = this.missingEagleViews[viewKey] === true;
        if ((cachedView && !cachedView.stale) || isMissing) {
          // The watch carries the version of the data already held, so a change in between is reported.
          if (!this.watchMutationPending && !this.acknowledgedEagleViews.has(viewKey)) {
            viewsToWatch.push({
              view: rendererView,
              eagleId,
              version: isMissing ? null : cachedView?.version,
            });
          }
        } else if (!this.pendingEagleViewFetches.get(rendererView)?.has(eagleId)) {
          const fetchRetryTime = this.failedFetchRetryTimes.get(viewKey) ?? 0;
          if (fetchRetryTime > currentTime) nextRetryTime = Math.min(nextRetryTime, fetchRetryTime);
          else eagleIdsToFetch.push(eagleId);
        }
      }
      if (eagleIdsToFetch.length) this.fetchMissingEagleViews(rendererView, eagleIdsToFetch, streamSession);
    }
    if (!this.watchMutationPending && (viewsToWatch.length || viewsToUnwatch.length)) {
      if (this.watchMutationRetryAt > currentTime)
        nextRetryTime = Math.min(nextRetryTime, this.watchMutationRetryAt);
      else void this.updateAcknowledgedEagleWatches(viewsToWatch, viewsToUnwatch, streamSession);
    }
    if (nextRetryTime !== Infinity) this.scheduleSynchronization(nextRetryTime);
  }

  private fetchMissingEagleViews(
    rendererView: EagleView,
    eagleIds: readonly string[],
    streamSession: AbortController,
  ): void {
    let pendingFetches = this.pendingEagleViewFetches.get(rendererView);
    if (!pendingFetches) this.pendingEagleViewFetches.set(rendererView, (pendingFetches = new Map()));
    for (const eagleId of eagleIds) pendingFetches.set(eagleId, true);
    this.api.fetchEagles(rendererView, eagleIds, (fetchedEagleIds, fetchedViews) => {
      // A closed session or fatal failure has already discarded its pending fetches.
      if (
        this.streamSession !== streamSession ||
        streamSession.signal.aborted ||
        this.isDisposed ||
        this.hasFatalFailure
      )
        return;
      this.publishFetchedEagleViews(rendererView, fetchedEagleIds, fetchedViews);
    });
  }

  private publishFetchedEagleViews(
    rendererView: EagleView,
    eagleIds: readonly string[],
    fetchedViews: FetchedViews,
  ): void {
    const failedEagleIds = new Set(fetchedViews.failedIds);
    const foundEagleIds = new Set<string>();
    const currentEagleViews: EagleViewData[] = [];
    const pendingFetches = this.pendingEagleViewFetches.get(rendererView);
    for (const fetchedView of fetchedViews.views) {
      foundEagleIds.add(fetchedView.eagleId);
      if (
        this.requiredEagleViews.get(rendererView)?.has(fetchedView.eagleId) &&
        pendingFetches?.get(fetchedView.eagleId)
      )
        currentEagleViews.push(fetchedView);
    }
    const missingEagleIds: string[] = [];
    for (const eagleId of eagleIds) {
      const viewKey = eagleViewKey(rendererView, eagleId);
      const responseIsCurrent = pendingFetches?.get(eagleId);
      pendingFetches?.delete(eagleId);
      if (!this.requiredEagleViews.get(rendererView)?.has(eagleId) || !responseIsCurrent) continue;
      if (failedEagleIds.has(eagleId))
        this.failedFetchRetryTimes.set(viewKey, Date.now() + FETCH_RETRY_DELAY_MS);
      else {
        this.failedFetchRetryTimes.delete(viewKey);
        if (!foundEagleIds.has(eagleId)) missingEagleIds.push(eagleId);
      }
    }
    if (pendingFetches?.size === 0) this.pendingEagleViewFetches.delete(rendererView);
    if (currentEagleViews.length)
      this.dispatch(EagleViewsActions.viewsReceived({ views: currentEagleViews }));
    if (missingEagleIds.length)
      this.dispatch(EagleViewsActions.viewsMissing({ view: rendererView, eagleIds: missingEagleIds }));
    if (fetchedViews.error !== undefined && !isCancelledRequest(fetchedViews.error)) {
      this.reportSynchronizationFailure(fetchedViews.error);
      this.dispatch(EagleViewsActions.viewsFailed({ view: rendererView, eagleIds: fetchedViews.failedIds }));
    }
    this.scheduleSynchronization();
  }

  private async updateAcknowledgedEagleWatches(
    viewsToWatch: EntityVersionViewSubscriptionRequest[],
    viewsToUnwatch: EagleViewRef[],
    streamSession: AbortController,
  ): Promise<void> {
    this.watchMutationPending = true;
    try {
      await this.api.updateEntityVersionSubscriptions(viewsToWatch, viewsToUnwatch, streamSession.signal);
      if (this.streamSession !== streamSession || streamSession.signal.aborted || this.isDisposed) return;
      for (const viewToUnwatch of viewsToUnwatch)
        this.acknowledgedEagleViews.delete(eagleViewKey(viewToUnwatch.view, viewToUnwatch.eagleId));
      for (const viewToWatch of viewsToWatch)
        this.acknowledgedEagleViews.set(eagleViewKey(viewToWatch.view, viewToWatch.eagleId), viewToWatch);
      this.watchMutationFailures = 0;
      this.watchMutationRetryAt = 0;
    } catch (mutationError) {
      if (this.streamSession !== streamSession || this.isDisposed || isCancelledRequest(mutationError))
        return;
      this.reportSynchronizationFailure(mutationError);
      if (isDefiniteWatchRejection(mutationError) && !this.hasFatalFailure) {
        this.watchMutationRetryAt =
          Date.now() +
          Math.min(MAX_RETRY_DELAY_MS, WATCH_RETRY_BASE_MS * 2 ** Math.min(this.watchMutationFailures++, 16));
      }
    } finally {
      if (this.streamSession === streamSession && !streamSession.signal.aborted) {
        this.watchMutationPending = false;
        this.scheduleSynchronization();
      }
    }
  }

  private reportSynchronizationFailure(synchronizationError: unknown): void {
    if (!shouldRetryRequest(synchronizationError)) {
      this.hasFatalFailure = true;
      this.pendingEagleViewFetches.clear();
      this.failedFetchRetryTimes.clear();
      clearTimeout(this.synchronizationTimer);
      this.synchronizationTimer = undefined;
      this.nextSynchronizationAt = Infinity;
    }
    this.dispatch(
      EagleViewsActions.syncFailed({
        message:
          synchronizationError instanceof Error ? synchronizationError.message : String(synchronizationError),
        at: Date.now(),
      }),
    );
  }

  /** Keep the earliest wakeup; immediate wakes still respect each operation's retry deadline. */
  private scheduleSynchronization(runAt = Date.now()): void {
    if (
      this.isDisposed ||
      this.hasFatalFailure ||
      !this.streamSession ||
      this.streamSession.signal.aborted ||
      runAt >= this.nextSynchronizationAt
    )
      return;
    clearTimeout(this.synchronizationTimer);
    this.nextSynchronizationAt = runAt;
    this.synchronizationTimer = setTimeout(
      () => {
        this.synchronizationTimer = undefined;
        this.nextSynchronizationAt = Infinity;
        this.synchronizeEagleViews();
      },
      Math.max(0, runAt - Date.now()),
    );
  }
}

const eagleViewKey = (rendererView: EagleView, eagleId: string): string => `${rendererView}:${eagleId}`;
const isCancelledRequest = (requestError: unknown): boolean =>
  requestError instanceof HerdGraphQLError && requestError.codes.includes('ABORTED');
