import { z } from 'zod';
import {
  boardQuerySchema,
  DEFAULT_SORT,
  filtersSchema,
  idSchema,
  LIMITS,
  selectionQuerySchema,
  sortSchema,
} from '@herd/contract';

/** GraphQL inputs of the board, count and filter-options subscriptions, built from the shared contract schemas. */
export const boardCountQueryInputSchema = selectionQuerySchema.extend({
  filters: filtersSchema.nullish().transform((filters) => filters ?? {}),
});

export const boardQueryInputSchema = boardCountQueryInputSchema.extend({
  groupBy: boardQuerySchema.shape.groupBy,
  sort: sortSchema.nullish().transform((sort) => sort ?? DEFAULT_SORT),
});

export const filterOptionsQueryInputSchema = selectionQuerySchema;

const EAGLE_CODE_SEARCH_TEXT_PATTERN = /^[^\u0000\uD800-\uDFFF]*$/u;
export const eagleCodeSearchInputSchema = z.object({
  ids: z.array(idSchema),
  text: z
    .string()
    .max(LIMITS.maxTextLength)
    .regex(EAGLE_CODE_SEARCH_TEXT_PATTERN, 'Search text must contain valid Unicode without NUL'),
});

/** Versions are opaque: `null` watches a missing entity, an absent version requests an initial check. */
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
