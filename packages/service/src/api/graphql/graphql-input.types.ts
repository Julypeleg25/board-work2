import type { z } from 'zod';
import type { eagleSelectionQuerySchema } from '@herd/models';
import type {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  eagleBankInputSchema,
  eagleCodeSearchInputSchema,
} from './graphql-input.schemas';

export type BoardQueryInput = z.input<typeof boardQueryInputSchema>;
export type BoardCountQueryInput = z.input<typeof boardCountQueryInputSchema>;
export type FilterOptionsQueryInput = z.input<typeof eagleSelectionQuerySchema>;
export type EagleBankInput = z.input<typeof eagleBankInputSchema>;
export type EagleBankQuery = z.output<typeof eagleBankInputSchema>;
export type EagleCodeSearchInput = z.input<typeof eagleCodeSearchInputSchema>;
