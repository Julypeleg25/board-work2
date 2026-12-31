import { z } from 'zod';
import {
  DEFAULT_CHANGE_LOG_RETENTION_MS,
  DEFAULT_EAGLES_PER_BUILD_CHUNK,
  DEFAULT_MIGRATION_LOCK_TIMEOUT_MS,
  SHORTEST_CHANGE_LOG_RETENTION_MS,
} from './board-db-config.constants';

export const boardDbEnvironmentSchema = z.object({
  HERD_BOARD_DB_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HERD_BOARD_DB_PRIMARY_URL_OPR: z.url().optional(),
  HERD_BOARD_DB_PRIMARY_URL_DRL: z.url().optional(),
  HERD_BOARD_DB_PRIMARY_URL_SIM: z.url().optional(),
  HERD_BOARD_DB_CHANGE_LOG_RETENTION_MS: z.coerce
    .number()
    .int()
    .min(SHORTEST_CHANGE_LOG_RETENTION_MS)
    .default(DEFAULT_CHANGE_LOG_RETENTION_MS),
  HERD_BOARD_DB_MIGRATION_LOCK_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_MIGRATION_LOCK_TIMEOUT_MS),
  HERD_BOARD_DB_EAGLES_PER_BUILD_CHUNK: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_EAGLES_PER_BUILD_CHUNK),
});
