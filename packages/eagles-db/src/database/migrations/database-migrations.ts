import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS } from '../database.tokens';
import { MIGRATION_TABLE } from './database-migrations.constants';
import { sqlMigrationSource } from './sql-migration-source';

@Injectable()
export class DatabaseMigrations implements OnModuleInit {
  private readonly logger = new Logger(DatabaseMigrations.name);

  constructor(@Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[]) {}

  async onModuleInit(): Promise<void> {
    for (const { reality, pool } of this.databasePools) {
      const [, appliedMigrations]: [number, string[]] = await pool.migrate
        .latest({ migrationSource: sqlMigrationSource, tableName: MIGRATION_TABLE })
        .catch((error: Error) => {
          throw new Error(`Database migrations failed for reality ${reality}: ${error.message}`, {
            cause: error,
          });
        });

      this.logger.log({ message: 'Database migrations are applied', reality, appliedMigrations });
    }
  }
}
