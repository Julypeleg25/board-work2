import { Logger } from '@nestjs/common';
import { getErrorInfo } from '../../common/logging/error-info.utils';
import { FAILED_FETCH_RETRY_DELAY_MS } from '../../database/database-query-fetcher/database-query-fetcher.constants';
import type { DatabaseQueryFetchResult } from '../../database/database-query-fetcher/database-query-fetcher.types';
import type { WalPosition } from '../../database/wal/wal-position.types';
import { getRequiredWalPosition } from '../../database/wal/wal-position.utils';
import type {
  EntityDataVersionFetchDependencies,
  EntityDataVersionsListener,
} from './entity-data-version-fetcher.types';

const logger = new Logger('EntityDataVersionFetcher');

export class EntityDataVersionFetcher {
  private readonly pendingEntityIds = new Set<string>();
  private readonly activeEntityIds = new Set<string>();
  private requiredWalPosition?: WalPosition;
  private latestVersionWalPosition?: WalPosition;
  private activeFetch?: Promise<void>;
  private retryTimer?: NodeJS.Timeout;

  constructor(
    private readonly dependencies: EntityDataVersionFetchDependencies,
    private readonly onEntityDataVersionsFetched: EntityDataVersionsListener,
  ) {}

  requestEntityDataVersions(entityIds: Iterable<string>, requiredWalPosition?: WalPosition): void {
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
  }

  getLatestVersionWalPosition(): WalPosition | undefined {
    return this.latestVersionWalPosition;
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
    const requiredWalPosition = this.updateRequiredWalPosition();

    try {
      const fetchResult = await this.fetchEntityDataVersions(entityIds, requiredWalPosition);

      this.latestVersionWalPosition = fetchResult.queryWalPosition;
      this.onEntityDataVersionsFetched(fetchResult.queryResult, this.activeEntityIds);
    } catch (error) {
      if (this.dependencies.shutdownSignal.aborted) return;

      if (this.activeEntityIds.size && requiredWalPosition) {
        this.requiredWalPosition = getRequiredWalPosition(this.requiredWalPosition, requiredWalPosition);
      }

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

  private updateRequiredWalPosition(): WalPosition | undefined {
    let requiredWalPosition = this.requiredWalPosition;

    if (this.latestVersionWalPosition) {
      requiredWalPosition = getRequiredWalPosition(requiredWalPosition, this.latestVersionWalPosition);
    }

    this.requiredWalPosition = undefined;

    return requiredWalPosition;
  }

  private fetchEntityDataVersions(
    entityIds: readonly string[],
    requiredWalPosition: WalPosition | undefined,
  ): Promise<DatabaseQueryFetchResult<ReadonlyMap<string, string>>> {
    return this.dependencies.databaseQueryFetcher.fetchQueryResultWithWalPositions(
      'entity_versions',
      (transaction) => this.dependencies.eagleEntityRepository.fetchEagleVersions(entityIds, transaction),
      { requiredWalPosition },
    );
  }
}
