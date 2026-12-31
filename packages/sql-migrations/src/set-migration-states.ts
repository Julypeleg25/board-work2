import type { Knex } from 'knex';
import type { MigrationConfig } from './migrations-config.types';
import { createKnexMigratorConfig } from './knex-migrator-config';
import { TIMES_APPLIED_COLUMN } from './migrations.constants';
import type {
  AppliedMigration,
  ChangedMigrations,
  MigrationsLocation,
  TransactionSettings,
} from './migrations.types';

// Knex creates the migrations state table and writes a row for each applied migration. This adds the one column
// Knex does not have: how many times the migration was applied to this database.
const fetchAppliedMigrations = async (
  transaction: Knex.Transaction,
  knexMigratorConfig: Knex.MigratorConfig,
  { migrationsStateTable, migrationsStateSchema }: MigrationsLocation,
): Promise<AppliedMigration[]> => {
  await transaction.migrate.list(knexMigratorConfig);
  await transaction.raw('ALTER TABLE ??.?? ADD COLUMN IF NOT EXISTS ?? integer NOT NULL DEFAULT 1', [
    migrationsStateSchema,
    migrationsStateTable,
    TIMES_APPLIED_COLUMN,
  ]);

  return transaction<AppliedMigration>(migrationsStateTable)
    .withSchema(migrationsStateSchema)
    .select({ name: 'name', timesApplied: TIMES_APPLIED_COLUMN });
};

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

    const appliedMigrations = await fetchAppliedMigrations(transaction, knexMigratorConfig, location);
    const timesAppliedByName = new Map(
      appliedMigrations.map(({ name, timesApplied }) => [name, timesApplied]),
    );
    // An applied migration is reverted when its state is down, and also when the configuration asks for it more
    // times than the database has applied it: it is then applied again below.
    const migrationsToRevert = migrationsConfig
      .filter(({ name, state, timesApplied }) => {
        const databaseTimesApplied = timesAppliedByName.get(name);

        return (
          databaseTimesApplied !== undefined && (state === 'down' || timesApplied > databaseTimesApplied)
        );
      })
      .map(({ name }) => name)
      .reverse();
    const migrationsToApply = migrationsConfig.filter(
      ({ name, state }) =>
        state === 'up' && (!timesAppliedByName.has(name) || migrationsToRevert.includes(name)),
    );

    for (const name of migrationsToRevert) await transaction.migrate.down({ ...knexMigratorConfig, name });
    for (const { name, timesApplied } of migrationsToApply) {
      await transaction.migrate.up({ ...knexMigratorConfig, name });
      await transaction(location.migrationsStateTable)
        .withSchema(location.migrationsStateSchema)
        .where({ name })
        .update({ [TIMES_APPLIED_COLUMN]: timesApplied });
    }

    return {
      revertedMigrations: migrationsToRevert,
      appliedMigrations: migrationsToApply.map(({ name }) => name),
    };
  });
};
