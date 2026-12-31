import type { z } from 'zod';
import type { CharacterType, EagleSelection, eagleSelectionQuerySchema } from '@herd/models';
import type {
  boardCountQueryInputSchema,
  boardQueryInputSchema,
  eagleCodeSearchInputSchema,
} from './graphql-input.schemas';

export type BoardQueryInput = z.input<typeof boardQueryInputSchema>;
export type BoardCountQueryInput = z.input<typeof boardCountQueryInputSchema>;
export type FilterOptionsQueryInput = z.input<typeof eagleSelectionQuerySchema>;
export type EagleBankInput = EagleSelection & { characterType: CharacterType };
export type EagleCodeSearchInput = z.input<typeof eagleCodeSearchInputSchema>;
