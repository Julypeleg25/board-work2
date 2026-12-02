import type { Provider } from '@nestjs/common';
import { SERVICE_CONFIG } from '../config/config.tokens';
import type { ServiceConfig } from '../config/service-config.types';
import { createDatabasePool } from '../database/database-pool.factory';
import {
  DATABASE_APPLICATION_NAMES,
  MAX_CHANGE_MONITOR_CONNECTIONS,
  MAX_WRITE_CONNECTIONS,
} from '../database/database-pool.constants';
import {
  DATABASE_WRITE_SHUTDOWN_CONTROLLER,
  DATABASE_CHANGE_MONITOR_POOL,
  DATABASE_READ_POOL,
  DATABASE_WRITE_POOL,
} from './database.tokens';

export const DATABASE_PROVIDERS: Provider[] = [
  {
    provide: DATABASE_WRITE_SHUTDOWN_CONTROLLER,
    useFactory: () => new AbortController(),
  },
  {
    provide: DATABASE_READ_POOL,
    inject: [SERVICE_CONFIG],
    useFactory: ({ database }: ServiceConfig) =>
      createDatabasePool({
        url: database.readUrl,
        maxConnections: database.readPoolMax,
        acquireTimeoutMs: database.acquireTimeoutMs,
        statementTimeoutMs: database.readStatementTimeoutMs,
        applicationName: DATABASE_APPLICATION_NAMES.READ,
      }),
  },
  {
    provide: DATABASE_CHANGE_MONITOR_POOL,
    inject: [SERVICE_CONFIG],
    useFactory: ({ database }: ServiceConfig) =>
      createDatabasePool({
        url: database.primaryUrl,
        maxConnections: MAX_CHANGE_MONITOR_CONNECTIONS,
        acquireTimeoutMs: database.acquireTimeoutMs,
        statementTimeoutMs: database.changeMonitorStatementTimeoutMs,
        applicationName: DATABASE_APPLICATION_NAMES.CHANGE_MONITOR,
      }),
  },
  {
    provide: DATABASE_WRITE_POOL,
    inject: [SERVICE_CONFIG, DATABASE_WRITE_SHUTDOWN_CONTROLLER],
    useFactory: (
      { database, eagleRowSync }: ServiceConfig,
      databaseWriteShutdownController: AbortController,
    ) =>
      createDatabasePool({
        url: database.primaryUrl,
        maxConnections: MAX_WRITE_CONNECTIONS,
        acquireTimeoutMs: database.acquireTimeoutMs,
        statementTimeoutMs: eagleRowSync.statementTimeoutMs,
        applicationName: DATABASE_APPLICATION_NAMES.WRITE,
        shutdownSignal: databaseWriteShutdownController.signal,
      }),
  },
];
