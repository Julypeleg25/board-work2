import type { FactoryProvider, Provider } from '@nestjs/common';
import { FilterOptionsRepository } from '../board/filter-options/filter-options.repository';
import { BoardQueryFetcher } from '../board/query/board-query-fetcher';
import { BoardQueryRepository } from '../board/query/board-query.repository';
import { SharedBoardSelections } from '../board/shared-queries/shared-board-selections';
import { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { EagleRowSync } from '../database/eagle-row-sync/eagle-row-sync';
import { ChangeLogCleanup } from '../database/change-log/change-log-cleanup';
import { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../database/database-query-fetcher/database-query-fetcher';
import { EagleEntityRepository } from '../eagles/entities/eagle-entity.repository';
import { EntityDataVersionSubscriptions } from '../eagles/entities/entity-data-version-subscriptions';
import { EaglePlanningNamesRepository } from '../eagles/lookup/eagle-planning-names.repository';
import { EagleSearchRepository } from '../eagles/lookup/eagle-search.repository';
import { DATABASE_READ_POOL } from './database.tokens';
import { registerEaglesMetrics } from './eagles.metrics';

const eaglesMetricsRegistrationProvider: FactoryProvider<void> = {
  provide: Symbol('EAGLES_METRICS_REGISTRATION'),
  inject: [
    DatabaseChangeMonitor,
    SharedQueryRegistry,
    SharedBoardSelections,
    EntityDataVersionSubscriptions,
    DATABASE_READ_POOL,
    EagleRowSync,
  ],
  useFactory: registerEaglesMetrics,
};

export const EAGLES_PROVIDERS: Provider[] = [
  DatabaseChangeMonitor,
  DatabaseQueryFetcher,

  SharedBoardSelections,
  BoardQueryRepository,
  FilterOptionsRepository,
  BoardQueryFetcher,
  SharedQueryRegistry,

  EagleEntityRepository,
  EntityDataVersionSubscriptions,
  EagleSearchRepository,
  EaglePlanningNamesRepository,

  EagleRowSync,
  ChangeLogCleanup,

  eaglesMetricsRegistrationProvider,
];
