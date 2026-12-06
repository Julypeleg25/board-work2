import type { z } from 'zod';
import type {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  filterOptionsQueryInputSchema,
} from './graphql-input.schemas';

export type BoardQueryInput = z.input<typeof boardQueryInputSchema>;
export type BoardCountQueryInput = z.input<typeof boardCountQueryInputSchema>;
export type FilterOptionsQueryInput = z.input<typeof filterOptionsQueryInputSchema>;
