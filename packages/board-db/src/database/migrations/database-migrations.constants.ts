import { join } from 'node:path';
import type { MigrationsLocation } from '@herd/sql-migrations';

export const BOARD_MIGRATIONS_LOCATION: MigrationsLocation = {
  migrationsDirectory: join(__dirname, '..', '..', '..', 'sql', 'migrations'),
  migrationsConfigFile: join(__dirname, '..', '..', '..', 'sql', 'migrations.json'),
  migrationsStateTable: 'board_db_migrations',
  migrationsStateSchema: 'public',
};
