import { loadMigrationsConfig } from '@herd/sql-migrations';
import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { BOARD_DB_CONFIG } from '../config/config.tokens';
import { loadBoardDbConfig } from '../config/board-db-config';
import type { BoardDbConfig } from '../config/board-db-config.types';
import { createDatabasePool } from '../database/database-pool.factory';
import type { RealityDatabasePool } from '../database/database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database/database.tokens';
import { BoardJobs } from '../database/jobs/board-jobs';
import { BoardMigrations } from '../database/migrations/board-migrations';
import { BOARD_MIGRATIONS_LOCATION } from '../database/migrations/board-migrations.constants';
import { SourceTablesReport } from '../database/source-tables/source-tables-report';

@Module({
  providers: [
    { provide: BOARD_DB_CONFIG, useFactory: loadBoardDbConfig },
    {
      provide: DATABASE_POOLS,
      inject: [BOARD_DB_CONFIG],
      useFactory: ({ realityDatabases }: BoardDbConfig): RealityDatabasePool[] =>
        realityDatabases.map(({ reality, url }) => ({ reality, pool: createDatabasePool(url) })),
    },
    { provide: MIGRATIONS_CONFIG, useFactory: () => loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION) },
    BoardMigrations,
    BoardJobs,
    SourceTablesReport,
  ],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[]) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.databasePools.map(({ pool }) => pool.destroy()));
  }
}
