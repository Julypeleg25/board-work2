import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleDestroy,
} from '@nestjs/common';
import { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { EagleRowSync } from '../database/eagle-row-sync/eagle-row-sync';
import { ChangeLogCleanup } from '../database/change-log/change-log-cleanup';
import { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../database/database-query-fetcher/database-query-fetcher';
import { EntityDataVersionSubscriptions } from '../eagles/entities/entity-data-version-subscriptions';
import { SERVICE_SHUTDOWN_CONTROLLER } from './eagles.tokens';

@Injectable()
export class EaglesLifecycle implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private readonly logger = new Logger(EaglesLifecycle.name);
  private readDatabaseAvailability?: Promise<void>;

  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly databaseQueryFetcher: DatabaseQueryFetcher,
    private readonly sharedQueryRegistry: SharedQueryRegistry,
    private readonly entityDataVersionSubscriptions: EntityDataVersionSubscriptions,
    private readonly eagleRowSync: EagleRowSync,
    private readonly changeLogCleanup: ChangeLogCleanup,

    @Inject(SERVICE_SHUTDOWN_CONTROLLER)
    private readonly serviceShutdownController: AbortController,
  ) {}

  onApplicationBootstrap(): void {
    this.readDatabaseAvailability = this.databaseQueryFetcher.updateIsReadDatabaseAvailable();
    this.databaseChangeMonitor.start({
      onDatabaseChanges: (notification) => {
        this.sharedQueryRegistry.notifyAffectedQueries(notification);
        this.entityDataVersionSubscriptions.onDatabaseChanges(notification);
      },
      onResumeFetches: () => {
        this.sharedQueryRegistry.resumePendingQueryFetches();
        this.entityDataVersionSubscriptions.resumePendingFetch();
      },
    });
    this.changeLogCleanup.start();
    this.eagleRowSync.start();
  }

  onModuleDestroy(): void {
    this.logger.log({ message: 'Service shutdown started' });
    this.serviceShutdownController.abort();
  }

  async onApplicationShutdown(): Promise<void> {
    const shutdownStartedAt = performance.now();
    this.sharedQueryRegistry.disposeAllQueries();

    await Promise.all([
      this.readDatabaseAvailability,
      this.databaseChangeMonitor.waitForPollingToStop(),
      this.eagleRowSync.waitForSyncToStop(),
      this.changeLogCleanup.waitForCleanupToStop(),
      this.entityDataVersionSubscriptions.shutdown(),
    ]);

    this.logger.log({
      message: 'Service components stopped',
      durationMs: Math.round(performance.now() - shutdownStartedAt),
    });
  }
}
