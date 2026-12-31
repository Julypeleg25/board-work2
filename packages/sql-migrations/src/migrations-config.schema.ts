import { z } from 'zod';

export const migrationsConfigSchema = z.array(
  z.strictObject({
    name: z.string(),
    state: z.enum(['up', 'down']),
    timesApplied: z.number().int().positive().default(1),
  }),
);
