import { Logger } from '@nestjs/common';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../common/fetch-retry.constants';
import { fetchEagleVersions } from './eagle-entity.queries';
import type { EntityVersionFetchDependencies, EntityVersionsListener } from './entity-version-fetcher.types';

const logger = new Logger('EntityVersionFetcher');

export class EntityVersionFetcher {
  private readonly queuedEntityIds = new Set<string>();
  private readonly fetchingEntityIds = new Set<string>();
  private activeFetch?: Promise<void>;
  private fetchRetryTimer?: NodeJS.Timeout;

  constructor(
    private readonly dependencies: EntityVersionFetchDependencies,
    private readonly onEntityVersionsFetched: EntityVersionsListener,
  ) {}

  requestEntityVersions(entityIds: Iterable<string>): void {
    for (const entityId of entityIds) this.queuedEntityIds.add(entityId);

    this.fetchIfRequired();
  }

  removeRequestedEntity(entityId: string): void {
    this.queuedEntityIds.delete(entityId);
    this.fetchingEntityIds.delete(entityId);
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  stop(): Promise<void> {
    clearTimeout(this.fetchRetryTimer);
    this.fetchRetryTimer = undefined;

    return this.activeFetch ?? Promise.resolve();
  }

  private fetchIfRequired(): void {
    if (this.activeFetch || this.fetchRetryTimer || !this.queuedEntityIds.size) return;
    if (!this.dependencies.databaseChangeMonitor.getIsChangePollingAvailable()) return;

    this.activeFetch = this.fetchAndNotifyEntityVersions().finally(() => {
      this.activeFetch = undefined;
      this.fetchIfRequired();
    });
  }

  private retryFailedFetchAfterDelay(): void {
    this.fetchRetryTimer = setTimeout(() => {
      this.fetchRetryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

  private async fetchAndNotifyEntityVersions(): Promise<void> {
    const entityIds = this.markQueuedEntityIdsAsFetching();

    try {
      const versionByEntityId = await this.dependencies.databaseQueryFetcher.fetchQueryResult(
        'entity_versions',
        (transaction) => fetchEagleVersions(entityIds, transaction),
      );

      this.onEntityVersionsFetched(versionByEntityId, this.fetchingEntityIds);
    } catch (error) {
      this.onEntityVersionFetchFailed(error, entityIds.length);
    } finally {
      this.fetchingEntityIds.clear();
    }
  }

  private onEntityVersionFetchFailed(error: unknown, entityCount: number): void {
    for (const entityId of this.fetchingEntityIds) this.queuedEntityIds.add(entityId);

    if (!this.dependencies.databaseChangeMonitor.getIsChangePollingAvailable()) return;
    if (this.queuedEntityIds.size) this.retryFailedFetchAfterDelay();

    logger.warn({
      message: 'Entity version fetch failed',
      entityCount,
      queuedEntityCount: this.queuedEntityIds.size,
      retryDelayMs: FAILED_FETCH_RETRY_DELAY_MS,
      error: getErrorInfo(error),
    });
  }

  private markQueuedEntityIdsAsFetching(): string[] {
    const entityIds = [...this.queuedEntityIds];

    for (const entityId of entityIds) this.fetchingEntityIds.add(entityId);
    this.queuedEntityIds.clear();

    return entityIds;
  }
}
