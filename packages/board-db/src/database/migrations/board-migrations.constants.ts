import { join } from 'node:path';
import type { MigrationsLocation } from '@herd/sql-migrations';

export const BOARD_MIGRATIONS_LOCATION: MigrationsLocation = {
  migrationsDirectory: join(__dirname, '..', '..', '..', 'sql', 'migrations'),
  migrationsConfigFile: join(__dirname, '..', '..', '..', 'sql', 'migrations.json'),
  migrationsStateTable: 'board_db_migrations',
  migrationsStateSchema: 'public',
};

export const LOCK_TIMEOUT_SETTING = 'lock_timeout';

export const EAGLES_PER_BUILD_CHUNK_SETTING = 'board.eagles_per_build_chunk';

export const BOARD_RESTORE_STATEMENT =
  'SELECT board.restore_on_source_tables(:eaglesPerBuildChunk) AS "isBoardRestored"';
