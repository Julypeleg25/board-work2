import { z } from 'zod';
import {
  type BoardCountQuery,
  boardQuerySchema,
  boardFiltersSchema,
  eagleSelectionQuerySchema,
  eagleSelectionSchema,
  boardSortSchema,
  characterTypeSchema,
} from '@herd/models';
import { convertEnglishKeysToHebrew } from '../../eagles/lookup/hebrew-keyboard.utils';
import { DEFAULT_SORT } from './graphql.constants';

export const boardCountQueryInputSchema = eagleSelectionQuerySchema.extend({
  filters: boardFiltersSchema.nullish().transform((filters) => filters ?? {}),
});

export const boardQueryInputSchema = boardCountQueryInputSchema.extend({
  groupBy: boardQuerySchema.shape.groupBy,
  sort: boardSortSchema.nullish().transform((sort) => sort ?? DEFAULT_SORT),
});

export const eagleBankInputSchema = eagleSelectionSchema
  .pick({ foxIds: true, owlIds: true, boarIds: true, presetIds: true, wolfIds: true, hawkIds: true })
  .extend({ characterType: characterTypeSchema })
  .transform(({ characterType: _characterType, ...selection }) => selection);

export const eagleCodeSearchInputSchema = z
  .object({
    characterType: characterTypeSchema,
    eagleIds: z.array(z.string()).nullish(),
    text: z.string().nullish(),
  })
  .transform(({ characterType, eagleIds, text }): BoardCountQuery => ({
    characterType,
    selection: { eagleIds: eagleIds ?? [] },
    filters: { mooseCodes: text ? [convertEnglishKeysToHebrew(text)] : [] },
  }));
