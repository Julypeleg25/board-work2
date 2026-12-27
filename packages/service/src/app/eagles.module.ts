import { Module } from '@nestjs/common';
import { BoardResolver } from '../api/graphql/board.resolver';
import { EagleEntityResolver } from '../api/graphql/eagle-entity.resolver';
import { EagleLookupResolver } from '../api/graphql/eagle-lookup.resolver';
import { FilterOptionsResolver } from '../api/graphql/filter-options.resolver';
import { HealthController } from '../api/http/health.controller';
import { MetricsController } from '../api/http/metrics.controller';
import { FilterOptionsRepository } from '../board/filter-options/filter-options.repository';
import { BoardQueryFetcher } from '../board/query/board-query-fetcher';
import { BoardQueryRepository } from '../board/query/board-query.repository';
import { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../database/database-query-fetcher/database-query-fetcher';
import { EagleSyncQueueMonitor } from '../database/eagle-sync-queue/eagle-sync-queue-monitor';
import { EagleEntityRepository } from '../eagles/entities/eagle-entity.repository';
import { EntityVersionSubscriptions } from '../eagles/entities/entity-version-subscriptions';
import { EaglePlanningNamesRepository } from '../eagles/lookup/eagle-planning-names.repository';
import { EagleSearchRepository } from '../eagles/lookup/eagle-search.repository';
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

    BoardQueryRepository,
    FilterOptionsRepository,
    BoardQueryFetcher,
    SharedQueryRegistry,

    EagleEntityRepository,
    EntityVersionSubscriptions,
    EagleSearchRepository,
    EaglePlanningNamesRepository,

    BoardResolver,
    FilterOptionsResolver,
    EagleEntityResolver,
    EagleLookupResolver,

    EaglesLifecycle,
  ],
})
export class EaglesModule {}
