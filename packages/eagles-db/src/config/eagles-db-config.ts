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

  const settings = parsedEnvironment.data;
  const urlByReality = {
    opr: settings.HERD_EAGLES_DB_PRIMARY_URL_OPR,
    drl: settings.HERD_EAGLES_DB_PRIMARY_URL_DRL,
    sim: settings.HERD_EAGLES_DB_PRIMARY_URL_SIM,
  };
  const databases = REALITIES.flatMap((reality): RealityDatabaseConfig[] => {
    const url = urlByReality[reality];

    return url === undefined ? [] : [{ reality, url }];
  });

  if (databases.length === 0) {
    throw new Error(
      'Invalid configuration: set HERD_EAGLES_DB_PRIMARY_URL_OPR, _DRL or _SIM to the primary database of a reality',
    );
  }

  return {
    port: settings.HERD_EAGLES_DB_PORT,
    databases,
    changeLogRetentionHours: settings.HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS,
  };
};
