import type { Knex } from 'knex';
import type { Client } from 'pg';
import {
  BOARD_SCHEMA,
  MIGRATION_LOCK_GROUP,
  MIGRATION_LOCK_ID,
  MIGRATION_TABLE,
  SQL_DIRECTORY,
} from './migrate.constants';
import type { MigrateResult } from './migrate.types';
import { readSqlFiles } from './sql-files.utils';
import { createSqlMigrationSource } from './sql-migration-source';
import { runSqlText } from './sql.utils';

const TAKE_LOCK_SQL = 'SELECT pg_advisory_lock($1, $2)';
const RELEASE_LOCK_SQL = 'SELECT pg_advisory_unlock($1, $2)';
const MIGRATION_LOCK = [MIGRATION_LOCK_GROUP, MIGRATION_LOCK_ID];

// Two migration runs on one database go one after the other: the second waits here for the first.
const migrateUnderLock = async (
  database: Knex,
  migrate: () => Promise<MigrateResult>,
): Promise<MigrateResult> => {
  const lockConnection: Client = await database.client.acquireConnection();

  try {
    await lockConnection.query(TAKE_LOCK_SQL, MIGRATION_LOCK);

    try {
      return await migrate();
    } finally {
      await lockConnection.query(RELEASE_LOCK_SQL, MIGRATION_LOCK);
    }
  } finally {
    await database.client.releaseConnection(lockConnection);
  }
};

export const migrateDatabase = async (
  database: Knex,
  sqlDirectory = SQL_DIRECTORY,
): Promise<MigrateResult> => {
  const sqlFiles = readSqlFiles(sqlDirectory);
  const migratorConfig: Knex.MigratorConfig = {
    migrationSource: createSqlMigrationSource(sqlFiles.migrations),
    schemaName: BOARD_SCHEMA,
    tableName: MIGRATION_TABLE,
  };

  return migrateUnderLock(database, async () => {
    await runSqlText(database, sqlFiles.bootstrap);
    // Knex keeps its own lock row, which stays taken when a migration run is killed. The advisory lock already
    // guarantees that no other run is active, so the row is always safe to free.
    await database.migrate.forceFreeMigrationsLock(migratorConfig);

    const [, appliedMigrations]: [number, string[]] = await database.migrate.latest(migratorConfig);

    return { appliedMigrations, schemaVersion: sqlFiles.migrations[sqlFiles.migrations.length - 1].name };
  });
};
