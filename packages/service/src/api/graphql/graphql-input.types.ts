import type { z } from 'zod';
import type {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  filterOptionsQueryInputSchema,
} from './graphql-input.schemas';

/** Transport shapes before validation and source-name preprocessing. */
export type BoardQueryInput = z.input<typeof boardQueryInputSchema>;
export type BoardCountQueryInput = z.input<typeof boardCountQueryInputSchema>;
export type FilterOptionsQueryInput = z.input<typeof filterOptionsQueryInputSchema>;
