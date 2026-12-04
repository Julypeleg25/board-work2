import type { FactoryProvider, Provider } from '@nestjs/common';
import type { Knex } from 'knex';
import { FilterOptionsRepository } from '../board/filter-options/filter-options.repository';
import { BoardQueryFetcher } from '../board/query/board-query-fetcher';
import { BoardQueryRepository } from '../board/query/board-query.repository';
import { SharedBoardSelections } from '../board/shared-queries/shared-board-selections';
import { SharedQueryRegistry } from '../board/shared-queries/shared-query-registry';
import { SERVICE_CONFIG } from '../config/config.tokens';
import type { ServiceConfig } from '../config/service-config.types';
import { EagleRowSync } from '../database/eagle-row-sync/eagle-row-sync';
import { ChangeLogCleanup } from '../database/change-log/change-log-cleanup';
import { DatabaseChangeMonitor } from '../database/change-log/database-change-monitor';
import { DatabaseQueryFetcher } from '../database/database-query-fetcher/database-query-fetcher';
import { EagleEntityRepository } from '../eagles/entities/eagle-entity.repository';
import { EntityDataVersionSubscriptions } from '../eagles/entities/entity-data-version-subscriptions';
import { EaglePlanningNamesRepository } from '../eagles/lookup/eagle-planning-names.repository';
import { EagleSearchRepository } from '../eagles/lookup/eagle-search.repository';
import {
  DATABASE_WRITE_SHUTDOWN_CONTROLLER,
  DATABASE_READ_POOL,
  DATABASE_CHANGE_MONITOR_POOL,
  DATABASE_WRITE_POOL,
} from './database.tokens';
import { registerEaglesMetrics } from './eagles.metrics';
import { SERVICE_SHUTDOWN_CONTROLLER } from './eagles.tokens';

const databaseChangeMonitorProvider: FactoryProvider<DatabaseChangeMonitor> = {
  provide: DatabaseChangeMonitor,
  inject: [DATABASE_CHANGE_MONITOR_POOL, SERVICE_CONFIG],
  useFactory: (changeMonitorDatabasePool: Knex, { databaseChangeMonitor }: ServiceConfig) =>
    new DatabaseChangeMonitor(changeMonitorDatabasePool, databaseChangeMonitor),
};

const databaseQueryFetcherProvider: FactoryProvider<DatabaseQueryFetcher> = {
  provide: DatabaseQueryFetcher,
  inject: [DATABASE_READ_POOL, DatabaseChangeMonitor, SERVICE_SHUTDOWN_CONTROLLER],
  useFactory: (
    readDatabasePool: Knex,
    databaseChangeMonitor: DatabaseChangeMonitor,
    serviceShutdownController: AbortController,
  ) => new DatabaseQueryFetcher(readDatabasePool, databaseChangeMonitor, serviceShutdownController.signal),
};

const sharedQueryRegistryProvider: FactoryProvider<SharedQueryRegistry> = {
  provide: SharedQueryRegistry,
  inject: [
    FilterOptionsRepository,
    DatabaseQueryFetcher,
    DatabaseChangeMonitor,
    SharedBoardSelections,
    SERVICE_SHUTDOWN_CONTROLLER,
  ],
  useFactory: (
    filterOptionsRepository: FilterOptionsRepository,
    databaseQueryFetcher: DatabaseQueryFetcher,
    databaseChangeMonitor: DatabaseChangeMonitor,
    sharedBoardSelections: SharedBoardSelections,
    serviceShutdownController: AbortController,
  ) => {
    const boardQueryFetcher = new BoardQueryFetcher(
      new BoardQueryRepository(),
      filterOptionsRepository,
      databaseQueryFetcher,
    );

    return new SharedQueryRegistry(
      boardQueryFetcher,
      databaseChangeMonitor,
      sharedBoardSelections,
      serviceShutdownController.signal,
      {
        // Prototype switches, read here so the same image runs both ways: '0' restores a full query per change.
        isIncrementalBoardsEnabled: process.env.HERD_INCREMENTAL_BOARDS !== '0',
        isIncrementalBoardShadowCheckEnabled: process.env.HERD_INCREMENTAL_BOARD_SHADOW === '1',
      },
    );
  },
};

const entityDataVersionSubscriptionsProvider: FactoryProvider<EntityDataVersionSubscriptions> = {
  provide: EntityDataVersionSubscriptions,
  inject: [DatabaseQueryFetcher, EagleEntityRepository, DatabaseChangeMonitor, SERVICE_SHUTDOWN_CONTROLLER],
  useFactory: (
    databaseQueryFetcher: DatabaseQueryFetcher,
    eagleEntityRepository: EagleEntityRepository,
    databaseChangeMonitor: DatabaseChangeMonitor,
    serviceShutdownController: AbortController,
  ) =>
    new EntityDataVersionSubscriptions({
      databaseQueryFetcher,
      eagleEntityRepository,
      databaseChangeMonitor,
      shutdownSignal: serviceShutdownController.signal,
    }),
};

const eagleRowSyncProvider: FactoryProvider<EagleRowSync> = {
  provide: EagleRowSync,
  inject: [DATABASE_WRITE_POOL, SERVICE_CONFIG, DATABASE_WRITE_SHUTDOWN_CONTROLLER],
  useFactory: (
    writeDatabasePool: Knex,
    { eagleRowSync }: ServiceConfig,
    databaseWriteShutdownController: AbortController,
  ) => new EagleRowSync(writeDatabasePool, eagleRowSync, databaseWriteShutdownController.signal),
};

const changeLogCleanupProvider: FactoryProvider<ChangeLogCleanup> = {
  provide: ChangeLogCleanup,
  inject: [DATABASE_WRITE_POOL, DATABASE_WRITE_SHUTDOWN_CONTROLLER],
  useFactory: (writeDatabasePool: Knex, databaseWriteShutdownController: AbortController) =>
    new ChangeLogCleanup(writeDatabasePool, databaseWriteShutdownController.signal),
};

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
  {
    provide: SERVICE_SHUTDOWN_CONTROLLER,
    useFactory: () => new AbortController(),
  },

  databaseChangeMonitorProvider,
  databaseQueryFetcherProvider,

  SharedBoardSelections,
  FilterOptionsRepository,
  sharedQueryRegistryProvider,

  EagleEntityRepository,
  entityDataVersionSubscriptionsProvider,
  EagleSearchRepository,
  EaglePlanningNamesRepository,

  eagleRowSyncProvider,
  changeLogCleanupProvider,

  eaglesMetricsRegistrationProvider,
];
