import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import { DOWN_FILE, MIGRATION_TABLE, MIGRATIONS_DIRECTORY, UP_FILE } from './database-migrations.constants';

const runSqlFile = async (database: Knex, migration: string, file: string): Promise<void> => {
  const sql = readFileSync(join(MIGRATIONS_DIRECTORY, migration, file), 'utf8');

  await database.raw(sql.replaceAll('?', '\\?'));
};

export const listMigrationNames = (): string[] => readdirSync(MIGRATIONS_DIRECTORY).sort();

export const sqlMigrationSource: Knex.MigrationSource<string> = {
  getMigrations: async () => listMigrationNames(),
  getMigrationName: (migration) => migration,
  getMigration: async (migration) => ({
    up: (database) => runSqlFile(database, migration, UP_FILE),
    down: (database) => runSqlFile(database, migration, DOWN_FILE),
  }),
};

export const MIGRATOR_CONFIG: Knex.MigratorConfig = {
  migrationSource: sqlMigrationSource,
  tableName: MIGRATION_TABLE,
};
