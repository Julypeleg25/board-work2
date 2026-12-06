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

export class EntityDataVersionFetcher {
  private readonly pendingEntityIds = new Set<string>();
  private readonly activeEntityIds = new Set<string>();
  private requiredWalPosition?: WalPosition;
  private latestVersionWalPosition?: WalPosition;
  private activeFetch?: EntityDataVersionsFetch;
  private retryTimer?: NodeJS.Timeout;
  private isStopped = false;

  constructor(
    private readonly dependencies: EntityDataVersionFetchDependencies,
    private readonly onEntityDataVersionsFetched: EntityDataVersionsListener,
  ) {}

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

  removePendingEntity(entityId: string): void {
    this.pendingEntityIds.delete(entityId);
    this.activeEntityIds.delete(entityId);

    if (this.pendingEntityIds.size) return;

    this.requiredWalPosition = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  getLatestVersionWalPosition(): WalPosition | undefined {
    return this.latestVersionWalPosition;
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  stop(): Promise<void> {
    this.isStopped = true;
    this.activeFetch?.abortController.abort();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.pendingEntityIds.clear();
    this.activeEntityIds.clear();

    return this.activeFetch?.fetchPromise ?? Promise.resolve();
  }

  private fetchIfRequired(): void {
    if (this.isStopped || this.activeFetch || this.retryTimer || !this.pendingEntityIds.size) return;
    if (
      this.dependencies.shutdownSignal.aborted ||
      !this.dependencies.databaseChangeMonitor.isChangePollingAvailable()
    ) {
      return;
    }

    const abortController = new AbortController();
    const fetchPromise = this.fetchAndProcessEntityDataVersions(abortController.signal).finally(() => {
      this.activeFetch = undefined;
      this.activeEntityIds.clear();
      this.fetchIfRequired();
    });
    this.activeFetch = { abortController, fetchPromise };
    fetchPromise.catch((error) =>
      logger.error(
        'Entity data version fetch handling failed',
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      ),
    );
  }

  private retryFailedFetchAfterDelay(): void {
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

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

      logger.warn(
        `Entity data versions could not be fetched or processed: ${
          error instanceof Error ? (error.stack ?? error.message) : String(error)
        }`,
      );
    }
  }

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
