import {
  boardQuerySchema,
  boardFiltersSchema,
  eagleSelectionQuerySchema,
  eagleSelectionSchema,
  boardSortSchema,
  characterTypeSchema,
} from '@herd/models';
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
