import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import {
  DOWN_FILE_NAME,
  MIGRATION_SCHEMA,
  MIGRATION_TABLE,
  MIGRATIONS_DIRECTORY,
  UP_FILE_NAME,
} from './database-migrations.constants';
import type { SqlMigration } from './database-migrations.types';

const runSqlFile = async (database: Knex, migrationName: string, fileName: string): Promise<void> => {
  const sql = readFileSync(join(MIGRATIONS_DIRECTORY, migrationName, fileName), 'utf8');

  await database.raw(sql.replaceAll('?', '\\?'));
};

export const listMigrationNames = (): string[] => readdirSync(MIGRATIONS_DIRECTORY).sort();

export const sqlMigrationSource: Knex.MigrationSource<SqlMigration> = {
  getMigrations: async () => listMigrationNames().map((name) => ({ name })),
  getMigrationName: ({ name }) => name,
  getMigration: async ({ name }) => ({
    up: (database) => runSqlFile(database, name, UP_FILE_NAME),
    down: (database) => runSqlFile(database, name, DOWN_FILE_NAME),
  }),
};

export const KNEX_MIGRATOR_CONFIG: Knex.MigratorConfig = {
  migrationSource: sqlMigrationSource,
  tableName: MIGRATION_TABLE,
  schemaName: MIGRATION_SCHEMA,
};
