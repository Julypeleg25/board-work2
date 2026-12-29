import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import {
  DOWN_FILE,
  MIGRATION_SCHEMA,
  MIGRATION_TABLE,
  MIGRATIONS_DIRECTORY,
  UP_FILE,
} from './database-migrations.constants';
import type { SqlMigration } from './migrations-config.types';

const runSqlFile = async (database: Knex, migration: string, file: string): Promise<void> => {
  const sql = readFileSync(join(MIGRATIONS_DIRECTORY, migration, file), 'utf8');

  await database.raw(sql.replaceAll('?', '\\?'));
};

export const listMigrationNames = (): string[] => readdirSync(MIGRATIONS_DIRECTORY).sort();

export const sqlMigrationSource: Knex.MigrationSource<SqlMigration> = {
  getMigrations: async () => listMigrationNames().map((file) => ({ file })),
  getMigrationName: ({ file }) => file,
  getMigration: async ({ file }) => ({
    up: (database) => runSqlFile(database, file, UP_FILE),
    down: (database) => runSqlFile(database, file, DOWN_FILE),
  }),
};

export const MIGRATOR_CONFIG: Knex.MigratorConfig = {
  migrationSource: sqlMigrationSource,
  tableName: MIGRATION_TABLE,
  schemaName: MIGRATION_SCHEMA,
};
