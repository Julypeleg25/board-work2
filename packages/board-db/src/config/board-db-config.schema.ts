import { z } from 'zod';
import { DEFAULT_CHANGE_LOG_RETENTION_HOURS } from './board-db-config.constants';

export const boardDbEnvironmentSchema = z.object({
  HERD_BOARD_DB_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HERD_BOARD_DB_PRIMARY_URL_OPR: z.url().optional(),
  HERD_BOARD_DB_PRIMARY_URL_DRL: z.url().optional(),
  HERD_BOARD_DB_PRIMARY_URL_SIM: z.url().optional(),
  HERD_BOARD_DB_CHANGE_LOG_RETENTION_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_CHANGE_LOG_RETENTION_HOURS),
});
