import { Logger } from '@nestjs/common';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../database/database-query-fetcher/database-query-fetcher.constants';
import type {
  EntityDataVersionFetchDependencies,
  EntityDataVersionsListener,
} from './entity-data-version-fetcher.types';

const logger = new Logger('EntityDataVersionFetcher');

export class EntityDataVersionFetcher {
  private readonly pendingEntityIds = new Set<string>();
  private readonly activeEntityIds = new Set<string>();
  private activeFetch?: Promise<void>;
  private retryTimer?: NodeJS.Timeout;

  constructor(
    private readonly dependencies: EntityDataVersionFetchDependencies,
    private readonly onEntityDataVersionsFetched: EntityDataVersionsListener,
  ) {}

  requestEntityDataVersions(entityIds: Iterable<string>): void {
    for (const entityId of entityIds) this.pendingEntityIds.add(entityId);

    this.fetchIfRequired();
  }

  removePendingEntity(entityId: string): void {
    this.pendingEntityIds.delete(entityId);
    this.activeEntityIds.delete(entityId);
  }

  resumePendingFetch(): void {
    this.fetchIfRequired();
  }

  stop(): Promise<void> {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;

    return this.activeFetch ?? Promise.resolve();
  }

  private fetchIfRequired(): void {
    if (this.activeFetch || this.retryTimer || !this.pendingEntityIds.size) return;
    if (!this.dependencies.databaseChangeMonitor.isChangePollingAvailable()) return;

    this.activeFetch = this.fetchAndProcessEntityDataVersions().finally(() => {
      this.activeFetch = undefined;
      this.activeEntityIds.clear();
      this.fetchIfRequired();
    });
  }

  private retryFailedFetchAfterDelay(): void {
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.fetchIfRequired();
    }, FAILED_FETCH_RETRY_DELAY_MS);
  }

  private async fetchAndProcessEntityDataVersions(): Promise<void> {
    const entityIds = this.selectEntityIdsForFetch();

    try {
      const versionByEntityId = await this.dependencies.databaseQueryFetcher.fetchQueryResult(
        'entity_versions',
        (transaction) => this.dependencies.eagleEntityRepository.fetchEagleVersions(entityIds, transaction),
      );

      this.onEntityDataVersionsFetched(versionByEntityId, this.activeEntityIds);
    } catch (error) {
      if (this.dependencies.shutdownSignal.aborted) return;

      for (const entityId of this.activeEntityIds) this.pendingEntityIds.add(entityId);

      if (this.pendingEntityIds.size) this.retryFailedFetchAfterDelay();

      logger.warn({
        message: 'Entity data version fetch failed',
        entityCount: entityIds.length,
        pendingEntityCount: this.pendingEntityIds.size,
        retryDelayMs: FAILED_FETCH_RETRY_DELAY_MS,
        error: getErrorInfo(error),
      });
    }
  }

  private selectEntityIdsForFetch(): string[] {
    const entityIds = [...this.pendingEntityIds];

    for (const entityId of entityIds) this.activeEntityIds.add(entityId);
    this.pendingEntityIds.clear();

    return entityIds;
  }
}
