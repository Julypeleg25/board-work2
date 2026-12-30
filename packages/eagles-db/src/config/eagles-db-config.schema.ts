import { z } from 'zod';
import { DEFAULT_CHANGE_LOG_RETENTION_HOURS } from './eagles-db-config.constants';

export const eaglesDbEnvironmentSchema = z.object({
  HERD_EAGLES_DB_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HERD_EAGLES_DB_PRIMARY_URL_OPR: z.url().optional(),
  HERD_EAGLES_DB_PRIMARY_URL_DRL: z.url().optional(),
  HERD_EAGLES_DB_PRIMARY_URL_SIM: z.url().optional(),
  HERD_EAGLES_DB_CHANGE_LOG_RETENTION_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_CHANGE_LOG_RETENTION_HOURS),
});
