import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Knex } from 'knex';
import { SERVICE_CONFIG } from '../config/config.tokens';
import { loadServiceConfig } from '../config/service-config';
import type { ServiceConfig } from '../config/service-config.types';
import {
  CHANGE_MONITOR_STATEMENT_TIMEOUT_MS,
  DATABASE_POOL_NAMES,
  MAX_CHANGE_MONITOR_CONNECTIONS,
} from '../database/database-pool.constants';
import { createDatabasePool } from '../database/database-pool.factory';
import { DATABASE_CHANGE_MONITOR_POOL, DATABASE_READ_POOL } from '../database/database.tokens';

@Module({
  providers: [
    { provide: SERVICE_CONFIG, useFactory: loadServiceConfig },
    {
      provide: DATABASE_READ_POOL,
      inject: [SERVICE_CONFIG],
      useFactory: ({ database }: ServiceConfig) =>
        createDatabasePool({
          url: database.url,
          maxConnections: database.maxConnections,
          acquireTimeoutMs: database.acquireTimeoutMs,
          statementTimeoutMs: database.statementTimeoutMs,
          applicationName: DATABASE_POOL_NAMES.READ,
        }),
    },
    {
      provide: DATABASE_CHANGE_MONITOR_POOL,
      inject: [SERVICE_CONFIG],
      useFactory: ({ database }: ServiceConfig) =>
        createDatabasePool({
          url: database.url,
          maxConnections: MAX_CHANGE_MONITOR_CONNECTIONS,
          acquireTimeoutMs: database.acquireTimeoutMs,
          statementTimeoutMs: CHANGE_MONITOR_STATEMENT_TIMEOUT_MS,
          applicationName: DATABASE_POOL_NAMES.CHANGE_MONITOR,
        }),
    },
  ],
  exports: [SERVICE_CONFIG, DATABASE_READ_POOL, DATABASE_CHANGE_MONITOR_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE_READ_POOL)
    private readonly readDatabasePool: Knex,

    @Inject(DATABASE_CHANGE_MONITOR_POOL)
    private readonly changeMonitorDatabasePool: Knex,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.readDatabasePool.destroy(), this.changeMonitorDatabasePool.destroy()]);
  }
}
