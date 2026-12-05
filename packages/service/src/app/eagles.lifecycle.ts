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
import { EntityDataVersionSubscriptions } from '../eagles/entities/entity-data-version-subscriptions';
import { DATABASE_WRITE_SHUTDOWN_CONTROLLER } from './database.tokens';
import { SERVICE_SHUTDOWN_CONTROLLER } from './eagles.tokens';

@Injectable()
export class EaglesLifecycle implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private readonly logger = new Logger(EaglesLifecycle.name);
  private readonly changeMonitorUnsubscribeCallbacks: (() => void)[] = [];
  private shutdownPromise?: Promise<void>;

  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly sharedQueryRegistry: SharedQueryRegistry,
    private readonly entityDataVersionSubscriptions: EntityDataVersionSubscriptions,
    private readonly eagleRowSync: EagleRowSync,
    private readonly changeLogCleanup: ChangeLogCleanup,

    @Inject(SERVICE_SHUTDOWN_CONTROLLER)
    private readonly serviceShutdownController: AbortController,

    @Inject(DATABASE_WRITE_SHUTDOWN_CONTROLLER)
    private readonly databaseWriteShutdownController: AbortController,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      this.changeMonitorUnsubscribeCallbacks.push(
        this.databaseChangeMonitor.onDatabaseChanges((notification) =>
          this.sharedQueryRegistry.notifyAffectedQueries(notification),
        ),
      );

      this.changeMonitorUnsubscribeCallbacks.push(
        this.databaseChangeMonitor.onDatabaseChanges((notification) =>
          this.entityDataVersionSubscriptions.onDatabaseChanges(notification),
        ),
      );

      this.changeMonitorUnsubscribeCallbacks.push(
        this.databaseChangeMonitor.onMissedChanges((requiredWalPosition) =>
          this.sharedQueryRegistry.invalidateAllQueries(requiredWalPosition),
        ),
      );

      this.changeMonitorUnsubscribeCallbacks.push(
        this.databaseChangeMonitor.onMissedChanges((requiredWalPosition) =>
          this.entityDataVersionSubscriptions.invalidateAllEntityDataVersions(requiredWalPosition),
        ),
      );

      this.changeMonitorUnsubscribeCallbacks.push(
        this.databaseChangeMonitor.onResumeFetches(() =>
          this.sharedQueryRegistry.resumePendingQueryFetches(),
        ),
      );

      this.changeMonitorUnsubscribeCallbacks.push(
        this.databaseChangeMonitor.onResumeFetches(() =>
          this.entityDataVersionSubscriptions.resumePendingFetch(),
        ),
      );

      this.databaseChangeMonitor.start();
      this.changeLogCleanup.start();
      this.eagleRowSync.start();
    } catch (error) {
      process.exitCode = 1;

      try {
        await this.onApplicationShutdown();
      } catch (cleanupError) {
        process.exitCode = 1;
        this.logger.error(
          'Startup lifecycle cleanup failed',
          cleanupError instanceof Error ? (cleanupError.stack ?? cleanupError.message) : String(cleanupError),
        );
      }

      throw error;
    }
  }

  onModuleDestroy(): void {
    // Cancel query work before closing the transports.
    this.serviceShutdownController.abort();
  }

  onApplicationShutdown(): Promise<void> {
    return (this.shutdownPromise ??= this.shutdown());
  }

  private async shutdown(): Promise<void> {
    this.serviceShutdownController.abort();

    // Stop monitoring before removing its listeners.
    const stoppingChangeMonitor = this.stopAndLogFailure('Database change monitor', () =>
      this.databaseChangeMonitor.stop(),
    );

    this.databaseWriteShutdownController.abort();

    const stoppingEagleRowSync = this.stopAndLogFailure('Eagle row sync', () =>
      this.eagleRowSync.waitForSyncToStop(),
    );

    const stoppingChangeLogCleanup = this.stopAndLogFailure('Change-log cleanup', () =>
      this.changeLogCleanup.waitForCleanupToStop(),
    );

    for (const unsubscribe of this.changeMonitorUnsubscribeCallbacks.splice(0)) {
      unsubscribe();
    }

    await Promise.all([
      stoppingChangeMonitor,
      stoppingEagleRowSync,
      stoppingChangeLogCleanup,

      this.stopAndLogFailure('Shared query registry', () => this.sharedQueryRegistry.disposeAllQueries()),

      this.stopAndLogFailure('Entity data version subscriptions', () =>
        this.entityDataVersionSubscriptions.shutdown(),
      ),
    ]);
  }

  private async stopAndLogFailure(componentName: string, stop: () => void | Promise<void>): Promise<void> {
    try {
      await stop();
    } catch (error) {
      process.exitCode = 1;

      this.logger.error(
        `${componentName} shutdown failed`,
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    }
  }
}
