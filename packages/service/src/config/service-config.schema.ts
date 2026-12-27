import { z } from 'zod';

const postgresUrlSchema = z.url({ protocol: /^postgres(ql)?$/i });

export const serviceEnvironmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HERD_PG_URL: postgresUrlSchema,
  HERD_PG_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(8),
  HERD_PG_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1).default(30_000),
  HERD_PG_ACQUIRE_TIMEOUT_MS: z.coerce.number().int().min(1).default(10_000),
});
