import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { EAGLES_DB_CONFIG } from '../config/config.tokens';
import { loadEaglesDbConfig } from '../config/eagles-db-config';
import type { EaglesDbConfig } from '../config/eagles-db-config.types';
import { createDatabasePool } from '../database/database-pool.factory';
import type { RealityDatabasePool } from '../database/database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database/database.tokens';
import { BoardJobs } from '../database/jobs/board-jobs';
import { DatabaseMigrations } from '../database/migrations/database-migrations';
import { loadMigrationsConfig } from '../database/migrations/migrations-config';

@Module({
  providers: [
    { provide: EAGLES_DB_CONFIG, useFactory: loadEaglesDbConfig },
    {
      provide: DATABASE_POOLS,
      inject: [EAGLES_DB_CONFIG],
      useFactory: ({ realityDatabases }: EaglesDbConfig): RealityDatabasePool[] =>
        realityDatabases.map(({ reality, url }) => ({ reality, pool: createDatabasePool(url) })),
    },
    { provide: MIGRATIONS_CONFIG, useFactory: loadMigrationsConfig },
    DatabaseMigrations,
    BoardJobs,
  ],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[]) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.databasePools.map(({ pool }) => pool.destroy()));
  }
}
