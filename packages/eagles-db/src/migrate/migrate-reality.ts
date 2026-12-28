import type { RealityConfig } from '../config/eagles-db-config.types';
import { createPrimaryDatabase } from '../database/primary-database';
import { migrateDatabase } from './migrate';
import type { MigrateResult } from './migrate.types';

export const migrateReality = async ({ primaryUrl }: RealityConfig): Promise<MigrateResult> => {
  const database = createPrimaryDatabase(primaryUrl);

  try {
    return await migrateDatabase(database);
  } finally {
    await database.destroy();
  }
};
