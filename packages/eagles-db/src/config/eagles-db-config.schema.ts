import { z } from 'zod';

export const eaglesDbEnvironmentSchema = z.object({
  HERD_EAGLES_DB_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
});
