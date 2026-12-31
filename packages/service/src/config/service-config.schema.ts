import { z } from 'zod';

export const serviceEnvironmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HERD_PG_URL: z.url(),
  HERD_PG_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(8),
  HERD_PG_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1).default(30_000),
  HERD_PG_ACQUIRE_TIMEOUT_MS: z.coerce.number().int().min(1).default(10_000),
  HERD_BOARD_RESULT_LIMIT: z.coerce.number().int().min(1).default(10_000),
});
