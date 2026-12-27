import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Knex } from 'knex';
import { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import { EagleSyncQueueMonitor } from '../database/eagle-sync-queue/eagle-sync-queue-monitor';
import { EntityVersionSubscriptions } from '../eagles/entities/entity-version-subscriptions';
import { SERVICE_SHUTDOWN_CONTROLLER } from '../common/shutdown.tokens';
import { DATABASE_READ_POOL } from '../database/database.tokens';
import { registerEaglesMetrics } from './eagles.metrics';

const logger = new Logger('EaglesLifecycle');

@Injectable()
export class EaglesLifecycle implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private backgroundLoops: Promise<void>[] = [];

  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly sharedQueryRegistry: SharedQueryRegistry,
    private readonly entityVersionSubscriptions: EntityVersionSubscriptions,
    private readonly eagleSyncQueueMonitor: EagleSyncQueueMonitor,

    @Inject(DATABASE_READ_POOL)
    private readonly readDatabasePool: Knex,

    @Inject(SERVICE_SHUTDOWN_CONTROLLER)
    private readonly serviceShutdownController: AbortController,
  ) {}

  onApplicationBootstrap(): void {
    registerEaglesMetrics(
      this.databaseChangeMonitor,
      this.sharedQueryRegistry,
      this.entityVersionSubscriptions,
      this.readDatabasePool,
      this.eagleSyncQueueMonitor,
    );

    const changePollingLoop = this.databaseChangeMonitor.start({
      onDatabaseChanges: (notification) => {
        this.sharedQueryRegistry.notifyAffectedQueries(notification);
        this.entityVersionSubscriptions.onDatabaseChanges(notification);
      },
      onResumeFetches: () => {
        this.sharedQueryRegistry.resumePendingQueryFetches();
        this.entityVersionSubscriptions.resumePendingFetch();
      },
    });
    this.backgroundLoops = [changePollingLoop, this.eagleSyncQueueMonitor.start()];
  }

  onModuleDestroy(): void {
    logger.log({ message: 'Service shutdown started' });
    this.serviceShutdownController.abort();
  }

  async onApplicationShutdown(): Promise<void> {
    const shutdownStartedAt = performance.now();
    this.sharedQueryRegistry.disposeAllQueries();

    await Promise.all([...this.backgroundLoops, this.entityVersionSubscriptions.shutdown()]);

    logger.log({
      message: 'Service components stopped',
      durationMs: Math.round(performance.now() - shutdownStartedAt),
    });
  }
}
