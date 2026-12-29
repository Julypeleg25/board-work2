import { REALITIES } from './eagles-db-config.constants';
import { eaglesDbEnvironmentSchema } from './eagles-db-config.schema';
import type { EaglesDbConfig, Reality, RealityConfig } from './eagles-db-config.types';

export const loadEaglesDbConfig = (environment: NodeJS.ProcessEnv = process.env): EaglesDbConfig => {
  const parsedEnvironment = eaglesDbEnvironmentSchema.safeParse(environment);

  if (!parsedEnvironment.success) {
    throw new Error(
      `Invalid configuration:\n- ${parsedEnvironment.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n- ')}`,
    );
  }

  const settings = parsedEnvironment.data;
  const primaryUrlByReality: Record<Reality, string | undefined> = {
    opr: settings.HERD_EAGLES_DB_PRIMARY_URL_OPR,
    drl: settings.HERD_EAGLES_DB_PRIMARY_URL_DRL,
    sim: settings.HERD_EAGLES_DB_PRIMARY_URL_SIM,
  };
  // A reality with no primary URL is not installed in this environment and is skipped.
  const realities = REALITIES.flatMap((reality): RealityConfig[] => {
    const primaryUrl = primaryUrlByReality[reality];

    return primaryUrl === undefined ? [] : [{ reality, primaryUrl }];
  });

  if (realities.length === 0) {
    throw new Error(
      'Invalid configuration: set HERD_EAGLES_DB_PRIMARY_URL_OPR, _DRL or _SIM to the primary database of a reality',
    );
  }

  return {
    realities,
    port: settings.HERD_EAGLES_DB_PORT,
    changeLogRetentionHours: settings.HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS,
  };
};
