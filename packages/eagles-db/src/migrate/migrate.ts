import type { Knex } from 'knex';
import {
  BOARD_SCHEMA,
  MIGRATION_LOCK_CLASS,
  MIGRATION_LOCK_OBJECT,
  MIGRATION_TABLE,
  SQL_DIRECTORY,
} from './migrate.constants';
import type { LockConnection, MigrateResult } from './migrate.types';
import { readSqlFiles } from './sql-files.utils';
import { createSqlMigrationSource } from './sql-migration-source';
import { runSqlFile } from './sql.utils';

const TAKE_LOCK_SQL = 'SELECT pg_advisory_lock($1, $2)';
const RELEASE_LOCK_SQL = 'SELECT pg_advisory_unlock($1, $2)';

export const migrateDatabase = async (
  database: Knex,
  sqlDirectory = SQL_DIRECTORY,
): Promise<MigrateResult> => {
  const files = readSqlFiles(sqlDirectory);
  const config: Knex.MigratorConfig = {
    migrationSource: createSqlMigrationSource(files.migrations),
    schemaName: BOARD_SCHEMA,
    tableName: MIGRATION_TABLE,
  };
  const lock = [MIGRATION_LOCK_CLASS, MIGRATION_LOCK_OBJECT];
  const lockConnection: LockConnection = await database.client.acquireConnection();

  try {
    await lockConnection.query(TAKE_LOCK_SQL, lock);

    try {
      await runSqlFile(database, files.bootstrap);
      await database.migrate.forceFreeMigrationsLock(config);

      const [, appliedMigrations]: [number, string[]] = await database.migrate.latest(config);

      return { appliedMigrations, schemaVersion: files.migrations[files.migrations.length - 1].name };
    } finally {
      await lockConnection.query(RELEASE_LOCK_SQL, lock);
    }
  } finally {
    await database.client.releaseConnection(lockConnection);
  }
};
