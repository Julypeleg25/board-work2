import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Knex } from 'knex';
import { DOWN_FILE_NAME, UP_FILE_NAME } from './sql-migrations.constants';
import type { Migration, MigrationsLocation } from './sql-migrations.types';

const runSqlFile = async (
  database: Knex,
  migrationsDirectory: string,
  migrationName: string,
  fileName: string,
): Promise<void> => {
  const sql = readFileSync(join(migrationsDirectory, migrationName, fileName), 'utf8');

  await database.raw(sql.replaceAll('?', '\\?')).catch((error: Error) => {
    throw new Error(
      `Migration ${migrationName} failed (${fileName}): ${error.message.replace(`${sql} - `, '')}`,
      { cause: error },
    );
  });
};

export const listMigrationNames = (migrationsDirectory: string): string[] =>
  readdirSync(migrationsDirectory).sort();

export const createKnexMigratorConfig = ({
  migrationsDirectory,
  migrationsStateTable,
  migrationsStateSchema,
}: MigrationsLocation): Knex.MigratorConfig => {
  const migrationSource: Knex.MigrationSource<Migration> = {
    getMigrations: async () => listMigrationNames(migrationsDirectory).map((name) => ({ name })),
    getMigrationName: ({ name }) => name,
    getMigration: async ({ name }) => ({
      up: (database) => runSqlFile(database, migrationsDirectory, name, UP_FILE_NAME),
      down: (database) => runSqlFile(database, migrationsDirectory, name, DOWN_FILE_NAME),
    }),
  };

  return { migrationSource, tableName: migrationsStateTable, schemaName: migrationsStateSchema };
};
