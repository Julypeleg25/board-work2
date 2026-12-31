import { REALITIES } from './board-db-config.constants';
import { boardDbEnvironmentSchema } from './board-db-config.schema';
import type { BoardDbConfig, RealityDatabaseConfig } from './board-db-config.types';

export const loadBoardDbConfig = (): BoardDbConfig => {
  const parsedEnvironment = boardDbEnvironmentSchema.safeParse(process.env);

  if (!parsedEnvironment.success) {
    throw new Error(
      `Invalid configuration:\n- ${parsedEnvironment.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n- ')}`,
    );
  }

  const environment = parsedEnvironment.data;
  const urlByReality = {
    opr: environment.HERD_BOARD_DB_PRIMARY_URL_OPR,
    drl: environment.HERD_BOARD_DB_PRIMARY_URL_DRL,
    sim: environment.HERD_BOARD_DB_PRIMARY_URL_SIM,
  };
  const realityDatabases = REALITIES.flatMap((reality): RealityDatabaseConfig[] => {
    const url = urlByReality[reality];

    return url === undefined ? [] : [{ reality, url }];
  });

  if (realityDatabases.length === 0) {
    throw new Error(
      'Invalid configuration: set HERD_BOARD_DB_PRIMARY_URL_OPR, _DRL or _SIM to the primary database of a reality',
    );
  }

  return {
    port: environment.HERD_BOARD_DB_PORT,
    realityDatabases,
    changeLogRetentionMs: environment.HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS,
    migrationLockTimeoutMs: environment.HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS,
    eaglesPerBuildChunk: environment.HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK,
  };
};
