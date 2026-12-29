import { Logger } from '@nestjs/common';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../common/fetch-retry.constants';
import { fetchEagleVersions } from './eagle-entity.queries';
import type {
  EntityVersionFetchDependencies,
  EntityVersionsListener,
  EntityWatchedGetter,
} from './entity-version-fetcher.types';

const logger = new Logger('EntityVersionFetcher');

export class EntityVersionFetcher {
  private readonly queuedEntityIds = new Set<string>();
  private activeFetch?: Promise<void>;
  private fetchRetryTimer?: NodeJS.Timeout;

  constructor(
    private readonly dependencies: EntityVersionFetchDependencies,
    private readonly onEntityVersionsFetched: EntityVersionsListener,
    private readonly getIsEntityWatched: EntityWatchedGetter,
  ) {}

  requestEntityVersions(entityIds: Iterable<string>): void {
    for (const entityId of entityIds) this.queuedEntityIds.add(entityId);

    this.fetchIfRequired();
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
    const entityIds = [...this.queuedEntityIds];

    this.queuedEntityIds.clear();

    try {
      const versionByEntityId = await this.dependencies.databaseQueryFetcher.fetchQueryResult(
        'entity_versions',
        (transaction) => fetchEagleVersions(entityIds, transaction),
      );

      this.onEntityVersionsFetched(versionByEntityId, entityIds);
    } catch (error) {
      this.onEntityVersionFetchFailed(error, entityIds);
    }
  }

  private onEntityVersionFetchFailed(error: unknown, entityIds: readonly string[]): void {
    for (const entityId of entityIds) {
      if (this.getIsEntityWatched(entityId)) this.queuedEntityIds.add(entityId);
    }

    if (!this.dependencies.databaseChangeMonitor.getIsChangePollingAvailable()) return;
    if (this.queuedEntityIds.size) this.retryFailedFetchAfterDelay();

    logger.warn({
      message: 'Entity version fetch failed',
      entityCount: entityIds.length,
      queuedEntityCount: this.queuedEntityIds.size,
      retryDelayMs: FAILED_FETCH_RETRY_DELAY_MS,
      error: getErrorInfo(error),
    });
  }
}
