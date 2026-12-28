import type { Knex } from 'knex';
import type { SqlFile } from './migrate.types';
import { runSqlFile } from './sql.utils';

export const createSqlMigrationSource = (files: readonly SqlFile[]): Knex.MigrationSource<SqlFile> => ({
  getMigrations: async () => [...files],
  getMigrationName: (file) => file.name,
  getMigration: async (file) => ({
    up: (database) => runSqlFile(database, file.sql),
    down: async () => {
      throw new Error(`Migration ${file.name} has no undo: add a new migration instead`);
    },
  }),
});
