import { z } from 'zod';

export const eaglesDbEnvironmentSchema = z.object({
  HERD_EAGLES_DB_PRIMARY_URL_0: z.url().optional(),
  HERD_EAGLES_DB_PRIMARY_URL_1: z.url().optional(),
  HERD_EAGLES_DB_PRIMARY_URL_2: z.url().optional(),
  HERD_EAGLES_DB_PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  HERD_EAGLES_DB_DRAIN_INTERVAL_MS: z.coerce.number().int().min(100).default(1_000),
});
