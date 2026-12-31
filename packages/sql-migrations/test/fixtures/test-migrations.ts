import { join } from 'node:path';
import type { Knex } from 'knex';
import type { MigrationsLocation } from '../../src/migrations.types';

interface DatabaseMarkerRow {
  marker: string | null;
  replica: boolean;
}

export const TEST_MIGRATIONS_LOCATION: MigrationsLocation = {
  migrationsDirectory: join(__dirname, 'migrations'),
  migrationsConfigFile: join(__dirname, 'migrations.json'),
  migrationsStateTable: 'sql_migrations_test_state',
  migrationsStateSchema: 'public',
};

export const TEST_DATABASE_URL = process.env.HERD_PG_URL ?? 'postgres://postgres@127.0.0.1:55433/postgres';

export const assertDisposableDatabase = async (database: Knex): Promise<void> => {
  const { rows } = await database.raw<{ rows: DatabaseMarkerRow[] }>(
    `SELECT shobj_description(oid, 'pg_database') AS marker, pg_is_in_recovery() AS replica
       FROM pg_database WHERE datname = current_database()`,
  );

  if (rows[0]?.marker !== 'herd-disposable-test' || rows[0]?.replica !== false) {
    throw new Error('Refusing to run outside the marked disposable Herd primary');
  }
};
