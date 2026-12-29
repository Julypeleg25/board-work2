import { z } from 'zod';

export const eaglesDbEnvironmentSchema = z.object({
  HERD_EAGLES_DB_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HERD_EAGLES_DB_PRIMARY_URL_OPR: z.url().optional(),
  HERD_EAGLES_DB_PRIMARY_URL_DRL: z.url().optional(),
  HERD_EAGLES_DB_PRIMARY_URL_SIM: z.url().optional(),
});
