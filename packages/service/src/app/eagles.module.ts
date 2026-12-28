import { Module } from '@nestjs/common';
import { BoardResolver } from '../api/graphql/resolvers/board.resolver';
import { EagleEntityResolver } from '../api/graphql/resolvers/eagle-entity.resolver';
import { EagleLookupResolver } from '../api/graphql/resolvers/eagle-lookup.resolver';
import { FilterOptionsResolver } from '../api/graphql/resolvers/filter-options.resolver';
import { HealthController } from '../api/http/health.controller';
import { MetricsController } from '../api/http/metrics.controller';
import { BoardQueryFetcher } from '../board/query/board-query-fetcher';
import { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../database/database-query-fetcher';
import { EagleSyncQueueMonitor } from '../database/eagle-sync-queue/eagle-sync-queue-monitor';
import { EntityVersionSubscriptions } from '../eagles/entities/entity-version-subscriptions';
import { DatabaseModule } from './database.module';
import { EaglesLifecycle } from './eagles.lifecycle';
import { ShutdownModule } from './shutdown.module';

@Module({
  imports: [DatabaseModule, ShutdownModule],
  controllers: [HealthController, MetricsController],
  providers: [
    DatabaseChangeMonitor,
    DatabaseQueryFetcher,
    EagleSyncQueueMonitor,

    BoardQueryFetcher,
    SharedQueryRegistry,

    EntityVersionSubscriptions,

    BoardResolver,
    FilterOptionsResolver,
    EagleEntityResolver,
    EagleLookupResolver,

    EaglesLifecycle,
  ],
})
export class EaglesModule {}
