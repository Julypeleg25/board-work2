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
import { EntityVersionSubscriptions } from '../eagles/entities/entity-version-subscriptions';
import { SERVICE_SHUTDOWN_CONTROLLER } from '../common/shutdown.tokens';
import { DATABASE_READ_POOL } from '../database/database.tokens';
import { registerEaglesMetrics } from './eagles.metrics';

const logger = new Logger('EaglesLifecycle');

@Injectable()
export class EaglesLifecycle implements OnApplicationBootstrap, OnModuleDestroy, OnApplicationShutdown {
  private changePollingLoop!: Promise<void>;

  constructor(
    private readonly databaseChangeMonitor: DatabaseChangeMonitor,
    private readonly sharedQueryRegistry: SharedQueryRegistry,
    private readonly entityVersionSubscriptions: EntityVersionSubscriptions,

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
    );

    this.changePollingLoop = this.databaseChangeMonitor.start({
      onDatabaseChanges: (changes) => {
        this.sharedQueryRegistry.onDatabaseChanges(changes);
        this.entityVersionSubscriptions.onDatabaseChanges(changes);
      },
      onPollingAvailable: () => {
        this.sharedQueryRegistry.resumePendingFetches();
        this.entityVersionSubscriptions.resumePendingFetches();
      },
    });
  }

  onModuleDestroy(): void {
    logger.log({ message: 'Service shutdown started' });
    this.serviceShutdownController.abort();
  }

  async onApplicationShutdown(): Promise<void> {
    const shutdownStartedAt = performance.now();

    await Promise.all([this.changePollingLoop, this.entityVersionSubscriptions.stop()]);

    logger.log({
      message: 'Service components stopped',
      durationMs: Math.round(performance.now() - shutdownStartedAt),
    });
  }
}
