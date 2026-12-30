import type { Knex } from 'knex';
import type { MigrationConfig } from './migrations-config.types';
import { createKnexMigratorConfig } from './knex-migrator-config';
import type {
  ChangedMigrations,
  Migration,
  MigrationsLocation,
  TransactionSettings,
} from './migrations.types';

export const setMigrationStates = (
  database: Knex,
  location: MigrationsLocation,
  migrationsConfig: readonly MigrationConfig[],
  transactionSettings: TransactionSettings,
): Promise<ChangedMigrations> => {
  const knexMigratorConfig = createKnexMigratorConfig(location);

  return database.transaction(async (transaction) => {
    for (const [name, value] of Object.entries(transactionSettings)) {
      await transaction.raw('SELECT set_config(:name, :value, true)', { name, value });
    }

    const [alreadyAppliedMigrations]: [Migration[]] = await transaction.migrate.list(knexMigratorConfig);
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
};
