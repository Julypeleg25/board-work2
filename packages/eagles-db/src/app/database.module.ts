import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { EAGLES_DB_CONFIG } from '../config/config.tokens';
import { loadEaglesDbConfig } from '../config/eagles-db-config';
import type { EaglesDbConfig } from '../config/eagles-db-config.types';
import {
  ACQUIRE_TIMEOUT_MS,
  DATABASE_POOL_NAME,
  MAX_CONNECTIONS,
  NO_STATEMENT_TIMEOUT_MS,
} from '../database/database-pool.constants';
import { createDatabasePool } from '../database/database-pool.factory';
import type { RealityDatabasePool } from '../database/database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database/database.tokens';
import { BoardMaintenance } from '../database/maintenance/board-maintenance';
import { DatabaseMigrations } from '../database/migrations/database-migrations';
import { loadMigrationsConfig } from '../database/migrations/migrations-config';

@Module({
  providers: [
    { provide: EAGLES_DB_CONFIG, useFactory: loadEaglesDbConfig },
    {
      provide: DATABASE_POOLS,
      inject: [EAGLES_DB_CONFIG],
      useFactory: ({ databases }: EaglesDbConfig): RealityDatabasePool[] =>
        databases.map(({ reality, url }) => ({
          reality,
          pool: createDatabasePool({
            url,
            maxConnections: MAX_CONNECTIONS,
            acquireTimeoutMs: ACQUIRE_TIMEOUT_MS,
            statementTimeoutMs: NO_STATEMENT_TIMEOUT_MS,
            applicationName: DATABASE_POOL_NAME,
          }),
        })),
    },
    { provide: MIGRATIONS_CONFIG, useFactory: loadMigrationsConfig },
    DatabaseMigrations,
    BoardMaintenance,
  ],
  exports: [EAGLES_DB_CONFIG, DATABASE_POOLS],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[]) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.databasePools.map(({ pool }) => pool.destroy()));
  }
}
