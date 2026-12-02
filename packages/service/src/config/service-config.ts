import { serviceEnvironmentSchema } from './service-config.schema';
import {
  EAGLE_ROW_SYNC_SETTINGS,
  DATABASE_CHANGE_MONITOR_SETTINGS,
  LISTEN_HOST,
  MAX_REQUEST_SIZE_BYTES,
  CHANGE_MONITOR_STATEMENT_TIMEOUT_MS,
} from './service-config.constants';
import { ConfigurationError } from './service-config.errors';
import type { ServiceConfig } from './service-config.types';

export const loadServiceConfig = (environment: NodeJS.ProcessEnv = process.env): ServiceConfig => {
  const parsedEnvironment = serviceEnvironmentSchema.safeParse(environment);

  if (!parsedEnvironment.success) {
    throw new ConfigurationError(
      parsedEnvironment.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }

  const settings = parsedEnvironment.data;

  return {
    host: LISTEN_HOST,
    port: settings.PORT,
    database: {
      readUrl: settings.HERD_PG_URL,
      primaryUrl: settings.HERD_PG_PRIMARY_URL,
      readPoolMax: settings.HERD_PG_POOL_MAX,
      acquireTimeoutMs: settings.HERD_PG_ACQUIRE_TIMEOUT_MS,
      readStatementTimeoutMs: settings.HERD_PG_STATEMENT_TIMEOUT_MS,
      changeMonitorStatementTimeoutMs: CHANGE_MONITOR_STATEMENT_TIMEOUT_MS,
    },
    transport: {
      maxRequestSizeBytes: MAX_REQUEST_SIZE_BYTES,
    },
    eagleRowSync: EAGLE_ROW_SYNC_SETTINGS,
    databaseChangeMonitor: DATABASE_CHANGE_MONITOR_SETTINGS,
  };
};
