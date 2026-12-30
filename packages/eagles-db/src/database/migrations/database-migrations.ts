import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Knex } from 'knex';
import type { RealityDatabasePool } from '../database-pool.types';
import { DATABASE_POOLS, MIGRATIONS_CONFIG } from '../database.tokens';
import type { AppliedMigration, MigrationsResult } from './database-migrations.types';
import type { MigrationConfig } from './migrations-config.types';
import { KNEX_MIGRATOR_CONFIG } from './sql-migration-source';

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
      const [alreadyAppliedMigrations]: [AppliedMigration[]] =
        await transaction.migrate.list(KNEX_MIGRATOR_CONFIG);
      const alreadyAppliedNames = new Set(alreadyAppliedMigrations.map(({ name }) => name));
      const migrationsToRevert = this.migrationsConfig
        .filter(({ name, state }) => state === 'down' && alreadyAppliedNames.has(name))
        .map(({ name }) => name)
        .reverse();
      const migrationsToApply = this.migrationsConfig
        .filter(({ name, state }) => state === 'up' && !alreadyAppliedNames.has(name))
        .map(({ name }) => name);

      for (const name of migrationsToRevert)
        await transaction.migrate.down({ ...KNEX_MIGRATOR_CONFIG, name });
      for (const name of migrationsToApply) await transaction.migrate.up({ ...KNEX_MIGRATOR_CONFIG, name });

      return { revertedMigrations: migrationsToRevert, appliedMigrations: migrationsToApply };
    });
  }
}
