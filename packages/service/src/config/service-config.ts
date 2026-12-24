import { serviceEnvironmentSchema } from './service-config.schema';
import type { ServiceConfig } from './service-config.types';

export const loadServiceConfig = (): ServiceConfig => {
  const parsedEnvironment = serviceEnvironmentSchema.safeParse(process.env);

  if (!parsedEnvironment.success) {
    throw new Error(
      `Invalid configuration:\n- ${parsedEnvironment.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('\n- ')}`,
    );
  }

  const settings = parsedEnvironment.data;

  return {
    port: settings.PORT,
    database: {
      readUrl: settings.HERD_PG_URL,
      primaryUrl: settings.HERD_PG_PRIMARY_URL,
      readPoolMax: settings.HERD_PG_POOL_MAX,
      acquireTimeoutMs: settings.HERD_PG_ACQUIRE_TIMEOUT_MS,
      readStatementTimeoutMs: settings.HERD_PG_STATEMENT_TIMEOUT_MS,
    },
  };
};
