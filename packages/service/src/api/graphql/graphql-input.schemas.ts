import { z } from 'zod';
import {
  boardQuerySchema,
  DEFAULT_SORT,
  filtersSchema,
  idSchema,
  selectionQuerySchema,
  sortSchema,
} from '@herd/contract';

export const boardCountQueryInputSchema = selectionQuerySchema.extend({
  filters: filtersSchema.nullish().transform((filters) => filters ?? {}),
});

export const boardQueryInputSchema = boardCountQueryInputSchema.extend({
  groupBy: boardQuerySchema.shape.groupBy,
  sort: sortSchema.nullish().transform((sort) => sort ?? DEFAULT_SORT),
});

export const filterOptionsQueryInputSchema = selectionQuerySchema;

export const entitySubscriptionChangesInputSchema = z.object({
  entitiesToWatch: z
    .array(
      z.object({
        id: idSchema,
        version: z.string().nullish(),
      }),
    )
    .nullish()
    .transform((entities) => entities ?? []),
  entityIdsToUnwatch: z
    .array(idSchema)
    .nullish()
    .transform((entityIds) => entityIds ?? []),
});

export const entityIdsInputSchema = z.array(idSchema);
