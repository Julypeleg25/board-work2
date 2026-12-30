import { join } from 'node:path';
import type { MigrationsLocation } from '../../src/sql-migrations.types';

export const TEST_MIGRATIONS_LOCATION: MigrationsLocation = {
  migrationsDirectory: join(__dirname, 'migrations'),
  migrationsConfigFile: join(__dirname, 'migrations.json'),
  migrationsStateTable: 'sql_migrations_test_state',
  migrationsStateSchema: 'public',
};

export const TEST_DATABASE_URL = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';
