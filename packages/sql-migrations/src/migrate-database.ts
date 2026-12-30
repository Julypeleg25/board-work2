import type { Knex } from 'knex';
import type { MigrationConfig } from './migrations-config.types';
import type { AppliedMigration, MigrationsResult } from './sql-migrations.types';

export const migrateDatabase = (
  database: Knex,
  migrationsConfig: readonly MigrationConfig[],
  knexMigratorConfig: Knex.MigratorConfig,
): Promise<MigrationsResult> =>
  database.transaction(async (transaction) => {
    const [alreadyAppliedMigrations]: [AppliedMigration[]] =
      await transaction.migrate.list(knexMigratorConfig);
    const alreadyAppliedNames = new Set(alreadyAppliedMigrations.map(({ name }) => name));
    const migrationsToRevert = migrationsConfig
      .filter(({ name, state }) => state === 'down' && alreadyAppliedNames.has(name))
      .map(({ name }) => name)
      .reverse();
    const migrationsToApply = migrationsConfig
      .filter(({ name, state }) => state === 'up' && !alreadyAppliedNames.has(name))
      .map(({ name }) => name);

    for (const name of migrationsToRevert) await transaction.migrate.down({ ...knexMigratorConfig, name });
    for (const name of migrationsToApply) await transaction.migrate.up({ ...knexMigratorConfig, name });

    return { revertedMigrations: migrationsToRevert, appliedMigrations: migrationsToApply };
  });
