import { type MigrationConfig, setMigrationStates } from '@herd/sql-migrations';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database.tokens';
import { BOARD_MIGRATIONS_LOCATION } from './board-migrations.constants';

@Injectable()
export class BoardMigrations implements OnModuleInit {
  private readonly logger = new Logger(BoardMigrations.name);

  constructor(
    @Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[],
    @Inject(MIGRATIONS_CONFIG) private readonly migrationsConfig: readonly MigrationConfig[],
  ) {}

  async onModuleInit(): Promise<void> {
    for (const { reality, pool } of this.databasePools) {
      const changedMigrations = await setMigrationStates(
        pool,
        BOARD_MIGRATIONS_LOCATION,
        this.migrationsConfig,
      ).catch((error: Error) => {
        throw new Error(`Board migrations failed for reality ${reality}: ${error.message}`, {
          cause: error,
        });
      });

      this.logger.log({
        message: 'Board migrations are in their configured states',
        reality,
        ...changedMigrations,
      });
    }
  }
}
