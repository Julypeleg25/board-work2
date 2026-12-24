import type { Provider } from '@nestjs/common';
import { SERVICE_CONFIG } from '../config/config.tokens';
import type { ServiceConfig } from '../config/service-config.types';
import { createDatabasePool } from '../database/database-pool.factory';
import {
  CHANGE_MONITOR_STATEMENT_TIMEOUT_MS,
  DATABASE_POOL_NAMES,
  MAX_CHANGE_MONITOR_CONNECTIONS,
  MAX_WRITE_CONNECTIONS,
} from '../database/database-pool.constants';
import { SYNC_STATEMENT_TIMEOUT_MS } from '../database/eagle-row-sync/eagle-row-sync.constants';
import { DATABASE_CHANGE_MONITOR_POOL, DATABASE_READ_POOL, DATABASE_WRITE_POOL } from './database.tokens';
import { SERVICE_SHUTDOWN_CONTROLLER, SERVICE_SHUTDOWN_SIGNAL } from './eagles.tokens';

export const DATABASE_PROVIDERS: Provider[] = [
  {
    provide: SERVICE_SHUTDOWN_CONTROLLER,
    useFactory: () => new AbortController(),
  },
  {
    provide: SERVICE_SHUTDOWN_SIGNAL,
    inject: [SERVICE_SHUTDOWN_CONTROLLER],
    useFactory: (serviceShutdownController: AbortController) => serviceShutdownController.signal,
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
        applicationName: DATABASE_POOL_NAMES.READ,
      }),
  },
  {
    provide: DATABASE_CHANGE_MONITOR_POOL,
    inject: [SERVICE_CONFIG, SERVICE_SHUTDOWN_SIGNAL],
    useFactory: ({ database }: ServiceConfig, shutdownSignal: AbortSignal) =>
      createDatabasePool({
        url: database.readUrl,
        maxConnections: MAX_CHANGE_MONITOR_CONNECTIONS,
        acquireTimeoutMs: database.acquireTimeoutMs,
        statementTimeoutMs: CHANGE_MONITOR_STATEMENT_TIMEOUT_MS,
        applicationName: DATABASE_POOL_NAMES.CHANGE_MONITOR,
        shutdownSignal,
      }),
  },
  {
    provide: DATABASE_WRITE_POOL,
    inject: [SERVICE_CONFIG, SERVICE_SHUTDOWN_SIGNAL],
    useFactory: ({ database }: ServiceConfig, shutdownSignal: AbortSignal) =>
      createDatabasePool({
        url: database.primaryUrl,
        maxConnections: MAX_WRITE_CONNECTIONS,
        acquireTimeoutMs: database.acquireTimeoutMs,
        statementTimeoutMs: SYNC_STATEMENT_TIMEOUT_MS,
        applicationName: DATABASE_POOL_NAMES.WRITE,
        shutdownSignal,
      }),
  },
];
