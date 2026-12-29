import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Knex } from 'knex';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database.tokens';
import { MIGRATION_TABLE } from './database-migrations.constants';
import type { CompletedMigration, MigrationConfig, MigrationsResult } from './migrations-config.types';
import { sqlMigrationSource } from './sql-migration-source';

const MIGRATOR_CONFIG = { migrationSource: sqlMigrationSource, tableName: MIGRATION_TABLE };

@Injectable()
export class DatabaseMigrations implements OnModuleInit {
  private readonly logger = new Logger(DatabaseMigrations.name);

  constructor(
    @Inject(DATABASE_POOLS) private readonly databasePools: readonly RealityDatabasePool[],
    @Inject(MIGRATIONS_CONFIG) private readonly migrationsConfig: readonly MigrationConfig[],
  ) {}

  async onModuleInit(): Promise<void> {
    for (const { reality, pool } of this.databasePools) {
      const migrationsResult = await this.migrate(pool).catch((error: Error) => {
        throw new Error(`Database migrations failed for reality ${reality}: ${error.message}`, {
          cause: error,
        });
      });

      this.logger.log({ message: 'Database migrations are applied', reality, ...migrationsResult });
    }
  }

  private migrate(pool: Knex): Promise<MigrationsResult> {
    return pool.transaction(async (transaction) => {
      const [completedMigrations]: [CompletedMigration[]] = await transaction.migrate.list(MIGRATOR_CONFIG);
      const completedNames = new Set(completedMigrations.map(({ name }) => name));
      const revertedMigrations = this.migrationsConfig
        .filter(({ name, state }) => state === 'down' && completedNames.has(name))
        .map(({ name }) => name)
        .reverse();
      const appliedMigrations = this.migrationsConfig
        .filter(({ name, state }) => state === 'up' && !completedNames.has(name))
        .map(({ name }) => name);

      for (const name of revertedMigrations) await transaction.migrate.down({ ...MIGRATOR_CONFIG, name });
      for (const name of appliedMigrations) await transaction.migrate.up({ ...MIGRATOR_CONFIG, name });

      return { revertedMigrations, appliedMigrations };
    });
  }
}
