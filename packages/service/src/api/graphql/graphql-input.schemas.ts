import { z } from 'zod';
import {
  boardQuerySchema,
  boardFiltersSchema,
  HerdMode,
  eagleSelectionQuerySchema,
  boardSortSchema,
} from '@herd/models';
import { DEFAULT_SORT } from './graphql.constants';

export const boardCountQueryInputSchema = eagleSelectionQuerySchema.extend({
  filters: boardFiltersSchema.nullish().transform((filters) => filters ?? {}),
});

export const boardQueryInputSchema = boardCountQueryInputSchema.extend({
  groupBy: boardQuerySchema.shape.groupBy,
  sort: boardSortSchema.nullish().transform((sort) => sort ?? DEFAULT_SORT),
});

export const eagleBankInputSchema = z
  .object({
    herdMode: z.enum(HerdMode),
    foxIds: z.array(z.string()).optional(),
    owlIds: z.array(z.string()).optional(),
    boarIds: z.array(z.string()).optional(),
    presetIds: z.array(z.string()).optional(),
    wolfIds: z.array(z.string()).optional(),
    hawkIds: z.array(z.string()).optional(),
  })
  .transform(({ herdMode: _herdMode, ...selection }) => selection);
