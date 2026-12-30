import { REALITIES } from './eagles-db-config.constants';
import { eaglesDbEnvironmentSchema } from './eagles-db-config.schema';
import type { EaglesDbConfig, RealityDatabaseConfig } from './eagles-db-config.types';

export const loadEaglesDbConfig = (): EaglesDbConfig => {
  const parsedEnvironment = eaglesDbEnvironmentSchema.safeParse(process.env);

  if (!parsedEnvironment.success) {
    throw new Error(
      `Invalid configuration:\n- ${parsedEnvironment.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n- ')}`,
    );
  }

  const environment = parsedEnvironment.data;
  const urlByReality = {
    opr: environment.HERD_EAGLES_DB_PRIMARY_URL_OPR,
    drl: environment.HERD_EAGLES_DB_PRIMARY_URL_DRL,
    sim: environment.HERD_EAGLES_DB_PRIMARY_URL_SIM,
  };
  const realityDatabases = REALITIES.flatMap((reality): RealityDatabaseConfig[] => {
    const url = urlByReality[reality];

    return url === undefined ? [] : [{ reality, url }];
  });

  if (realityDatabases.length === 0) {
    throw new Error(
      'Invalid configuration: set HERD_EAGLES_DB_PRIMARY_URL_OPR, _DRL or _SIM to the primary database of a reality',
    );
  }

  return {
    port: environment.HERD_EAGLES_DB_PORT,
    realityDatabases,
    changeLogRetentionHours: environment.HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS,
  };
};
