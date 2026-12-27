import type { Provider } from '@nestjs/common';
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

export const EAGLES_PROVIDERS: Provider[] = [
  DatabaseChangeMonitor,
  DatabaseQueryFetcher,

  BoardQueryRepository,
  FilterOptionsRepository,
  BoardQueryFetcher,
  SharedQueryRegistry,

  EagleEntityRepository,
  EntityVersionSubscriptions,
  EagleSearchRepository,
  EaglePlanningNamesRepository,

  EagleSyncQueueMonitor,
];
