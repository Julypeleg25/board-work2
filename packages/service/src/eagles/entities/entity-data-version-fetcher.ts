import { Logger } from '@nestjs/common';
import { entityVersionFetchDurationMetric } from '../../common/metrics/metrics';
import { getDatabaseReadErrorReason } from '../../database/database-read.errors';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../database/database-query-fetcher/database-query-fetcher.constants';
import type { DatabaseQueryFetchResult } from '../../database/database-query-fetcher/database-query-fetcher.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import { getRequiredWalPosition } from '../../database/wal/wal-position.utils';
import { ENTITY_VERSION_FETCH_BATCH_SIZE } from './entity-data-version-fetcher.constants';
import type {
  EntityDataVersionFetchDependencies,
  EntityDataVersionsFetch,
  EntityDataVersionsListener,
} from './entity-data-version-fetcher.types';

const logger = new Logger('EntityDataVersionFetcher');

/**
 * Fetches the data versions (content hashes) of subscribed entities for all connections, one batch at a time. A fetch
 * starts at once when work is pending and none is running or waiting for its retry; requests made meanwhile wait for
 * the next fetch. After a failed fetch, another attempt is scheduled after FAILED_FETCH_RETRY_DELAY_MS. Fetches wait
 * while change monitoring is unavailable and resume on its availability notification.
 */
export class EntityDataVersionFetcher {
  /** IDs that need a future fetch, oldest first. */
  private readonly pendingEntityIds = new Set<string>();
  /** IDs of the active fetch that are still subscribed without interruption since the fetch started. */
  private readonly activeEntityIds = new Set<string>();
  /** The position the next fetch of the pending IDs must include. */
  private requiredWalPosition?: WalPosition;
  /** The query WAL position of the latest processed version batch. */
  private latestVersionWalPosition?: WalPosition;
  private activeFetch?: EntityDataVersionsFetch;
  private retryTimer?: NodeJS.Timeout;
  private isStopped = false;

  constructor(
    private readonly dependencies: EntityDataVersionFetchDependencies,
    private readonly onEntityDataVersionsFetched: EntityDataVersionsListener,
  ) {}

  /**
   * Fetches these entities' versions from a snapshot including `requiredWalPosition` (default: the monitor's baseline
   * and every change sent to listeners). IDs being fetched are fetched again, so a newer change is never lost.
   */
  requestEntityDataVersions(entityIds: Iterable<string>, requiredWalPosition?: WalPosition): void {
    if (this.isStopped) return;
    let hasEntityIds = false;

    for (const entityId of entityIds) {
      this.pendingEntityIds.add(entityId);
      hasEntityIds = true;
    }

    if (!hasEntityIds) return;

    const position =
      requiredWalPosition ?? this.dependencies.databaseChangeMonitor.getLastNotifiedWalPosition();

    if (position) this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, position);

    this.fetchIfRequired();
  }

  /**
   * Called after the last connection unsubscribed from this entity. A running fetch is not cancelled, but its result
   * for this entity is neither sent nor fetched again after a failure.
   */
  removePendingEntity(entityId: string): void {
    this.pendingEntityIds.delete(entityId);
    this.activeEntityIds.delete(entityId);

    if (this.pendingEntityIds.size) return;

    this.requiredWalPosition = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  /**
   * A minimum position for documents fetched for clients: they are at least as recent as the latest processed
   * versions, not necessarily the exact documents those versions describe.
   */
  getLatestVersionWalPosition(): WalPosition | undefined {
    return this.latestVersionWalPosition;
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  /** Stops all fetches; resolves when the active fetch has completed its database work. */
  stop(): Promise<void> {
    this.isStopped = true;
    this.activeFetch?.abortController.abort();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.pendingEntityIds.clear();
    this.activeEntityIds.clear();

    return this.activeFetch?.fetchPromise ?? Promise.resolve();
  }

  /** Starts a fetch at once when work is pending and none is running or waiting for its retry. */
  private fetchIfRequired(): void {
    if (this.isStopped || this.activeFetch || this.retryTimer || !this.pendingEntityIds.size) return;
    // The availability notification calls this again once the change monitor is available.
    if (
      this.dependencies.shutdownSignal.aborted ||
      !this.dependencies.databaseChangeMonitor.isChangePollingAvailable()
    ) {
      return;
    }

    const abortController = new AbortController();
    // `finally` callbacks always run asynchronously, so the fetch is released only after it was assigned below,
    // even when it fails before its first await. Nothing before that await calls back into this fetcher.
    const fetchPromise = this.fetchAndProcessEntityDataVersions(abortController.signal).finally(() => {
      this.activeFetch = undefined;
      this.activeEntityIds.clear();
      this.fetchIfRequired();
    });
    this.activeFetch = { abortController, fetchPromise };
    // Fetch errors are handled inside; this logs an error escaping that handling. `stop()` returns the original
    // promise, so shutdown still receives such an error.
    fetchPromise.catch((error) =>
      logger.error(
        'Entity data version fetch handling failed',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      ),
    );
  }

  /** The retry uses the pending work current when it runs. */
  private retryFailedFetchAfterDelay(): void {
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

  /**
   * Fetches one batch and passes the versions of its still-subscribed IDs on. After a failure the still-subscribed IDs are
   * fetched again, after the pending ones. A fetch cancelled by stopping neither logs nor retries.
   */
  private async fetchAndProcessEntityDataVersions(signal: AbortSignal): Promise<void> {
    const entityIds = this.selectEntityIdsForFetch();
    const requiredWalPosition = this.updateRequiredWalPosition();

    try {
      const fetchResult = await this.fetchEntityDataVersions(entityIds, requiredWalPosition, signal);

      if (signal.aborted) return;

      this.latestVersionWalPosition = fetchResult.queryWalPosition;
      this.onEntityDataVersionsFetched(fetchResult.queryResult, this.activeEntityIds);
    } catch (error) {
      if (signal.aborted || this.dependencies.shutdownSignal.aborted) return;

      if (this.activeEntityIds.size && requiredWalPosition) {
        this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, requiredWalPosition);
      }

      for (const entityId of this.activeEntityIds) this.pendingEntityIds.add(entityId);

      if (this.pendingEntityIds.size) this.retryFailedFetchAfterDelay();

      // Logged last: the work and its retry are kept even if logging fails.
      logger.warn(
        `Entity data versions could not be fetched or processed: ${
          error instanceof Error ? (error.stack ?? error.message) : String(error)
        }`,
      );
    }
  }

  /** Moves the oldest pending IDs, up to one database batch, to the active fetch. */
  private selectEntityIdsForFetch(): string[] {
    const entityIds: string[] = [];

    for (const entityId of this.pendingEntityIds) {
      this.pendingEntityIds.delete(entityId);
      this.activeEntityIds.add(entityId);
      entityIds.push(entityId);

      if (entityIds.length === ENTITY_VERSION_FETCH_BATCH_SIZE) break;
    }

    return entityIds;
  }

  /**
   * Returns the selected batch's requirement: the pending requirement, raised to the latest processed versions (same
   * database history only), so versions never go back in time. Pending work keeps it only while some remains.
   */
  private updateRequiredWalPosition(): WalPosition | undefined {
    let requiredWalPosition = this.requiredWalPosition;

    if (
      this.latestVersionWalPosition &&
      (!requiredWalPosition ||
        this.latestVersionWalPosition.walSourceId === requiredWalPosition.walSourceId)
    ) {
      requiredWalPosition = getRequiredWalPosition(requiredWalPosition, this.latestVersionWalPosition);
    }

    this.requiredWalPosition = this.pendingEntityIds.size ? requiredWalPosition : undefined;

    return requiredWalPosition;
  }

  private async fetchEntityDataVersions(
    entityIds: readonly string[],
    requiredWalPosition: WalPosition | undefined,
    cancellationSignal: AbortSignal,
  ): Promise<DatabaseQueryFetchResult<ReadonlyMap<string, string>>> {
    const recordFetchDuration = entityVersionFetchDurationMetric.startTimer();

    try {
      const fetchResult = await this.dependencies.databaseQueryFetcher.fetchQueryResultWithWalPositions(
        (transaction) => this.dependencies.eagleEntityRepository.fetchEagleVersions(entityIds, transaction),
        { cancellationSignal, requiredWalPosition },
      );
      recordFetchDuration({ status: 'ok' });

      return fetchResult;
    } catch (error) {
      recordFetchDuration({ status: getDatabaseReadErrorReason(error) ?? 'error' });
      throw error;
    }
  }
}
