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
    boardResultLimit: settings.HERD_BOARD_RESULT_LIMIT,
    database: {
      url: settings.HERD_PG_URL,
      maxConnections: settings.HERD_PG_MAX_CONNECTIONS,
      acquireTimeoutMs: settings.HERD_PG_ACQUIRE_TIMEOUT_MS,
      statementTimeoutMs: settings.HERD_PG_STATEMENT_TIMEOUT_MS,
    },
  };
};
