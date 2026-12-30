import type { BoardDbConfig } from '../../src/config/board-db-config.types';

export const TEST_BOARD_DB_CONFIG: BoardDbConfig = {
  port: 3001,
  realityDatabases: [],
  changeLogRetentionMs: 10_800_000,
  migrationLockTimeoutMs: 30_000,
  eaglesPerBuildChunk: 500,
};
