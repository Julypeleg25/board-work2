import { PRIMARY_URL_VARIABLE_PREFIX, REALITIES } from './eagles-db-config.constants';
import { eaglesDbEnvironmentSchema } from './eagles-db-config.schema';
import type { EaglesDbConfig, RealityConfig } from './eagles-db-config.types';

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
  const realities = REALITIES.flatMap((reality): RealityConfig[] => {
    const primaryUrl = settings[`${PRIMARY_URL_VARIABLE_PREFIX}${reality}`];

    return primaryUrl === undefined ? [] : [{ reality, primaryUrl }];
  });

  if (realities.length === 0) {
    throw new Error(
      `Invalid configuration: set ${PRIMARY_URL_VARIABLE_PREFIX}0, _1 or _2 to the primary database of a reality`,
    );
  }

  return {
    realities,
    drainIntervalMs: settings.HERD_EAGLES_DB_DRAIN_INTERVAL_MS,
    port: settings.HERD_EAGLES_DB_PORT,
  };
};
