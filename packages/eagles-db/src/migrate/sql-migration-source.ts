import type { Knex } from 'knex';
import type { MigrationFile } from './migrate.types';
import { runSqlText } from './sql.utils';

export const createSqlMigrationSource = (
  sqlFiles: readonly MigrationFile[],
): Knex.MigrationSource<MigrationFile> => ({
  getMigrations: async () => [...sqlFiles],
  getMigrationName: (sqlFile) => sqlFile.name,
  getMigration: async (sqlFile) => ({
    up: (database) => runSqlText(database, sqlFile.sql),
    down: async () => {
      throw new Error(`Migration ${sqlFile.name} has no undo: add a new migration instead`);
    },
  }),
});
