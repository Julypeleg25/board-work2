import { join } from 'node:path';
import type { SqlMigrationsLocation } from '../../src/sql-migrations.types';

export const TEST_MIGRATIONS_LOCATION: SqlMigrationsLocation = {
  migrationsDirectory: join(__dirname, 'migrations'),
  migrationsConfigFile: join(__dirname, 'migrations.json'),
  historyTable: 'sql_migrations_test_history',
  historySchema: 'public',
};

export const TEST_DATABASE_URL = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';
