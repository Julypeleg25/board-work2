import type { Log } from '../common/log.types';
import type { EaglesDbConfig, RealityConfig } from '../config/eagles-db-config.types';
import { createPrimaryDatabase } from '../database/primary-database';
import { migrateDatabase } from './migrate';
import type { MigrateResult } from './migrate.types';

const migrateReality = async ({ primaryUrl }: RealityConfig): Promise<MigrateResult> => {
  const database = createPrimaryDatabase(primaryUrl);

  try {
    return await migrateDatabase(database);
  } finally {
    await database.destroy();
  }
};

export const migrateRealities = async ({ realities }: EaglesDbConfig, log: Log): Promise<void> => {
  for (const realityConfig of realities) {
    const migrateResult = await migrateReality(realityConfig);

    log('info', 'The database is migrated', { reality: realityConfig.reality, ...migrateResult });
  }
};
