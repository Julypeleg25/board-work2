import { join } from 'node:path';
import { createKnexMigratorConfig, type SqlMigrationsLocation } from '@herd/sql-migrations';

export const BOARD_MIGRATIONS_LOCATION: SqlMigrationsLocation = {
  migrationsDirectory: join(__dirname, '..', '..', '..', 'sql', 'migrations'),
  migrationsConfigFile: join(__dirname, '..', '..', '..', 'sql', 'migrations.json'),
  historyTable: 'board_db_migrations',
  historySchema: 'public',
};

export const KNEX_MIGRATOR_CONFIG = createKnexMigratorConfig(BOARD_MIGRATIONS_LOCATION);
