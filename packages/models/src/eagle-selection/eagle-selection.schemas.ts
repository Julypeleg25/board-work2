import { z } from 'zod';
import { herdEnvironmentSchema } from '../herd/herd-environment.schemas';

export const eagleSelectionSchema = z.object({
  foxIds: z.array(z.string()).optional(),
  owlIds: z.array(z.string()).optional(),
  boarIds: z.array(z.string()).optional(),
  presetIds: z.array(z.string()).optional(),
  wolfIds: z.array(z.string()).optional(),
  hawkIds: z.array(z.string()).optional(),
  eagleIds: z.array(z.string()).optional(),
  elephantIds: z.array(z.string()).optional(),
  campaignId: z.number().int().optional(),
});

export const eagleSelectionQuerySchema = z.object({
  herdEnvironment: herdEnvironmentSchema,
  selection: eagleSelectionSchema,
});
