import { z } from 'zod';
import { boardFiltersSchema } from '../board-filters/board-filters.schemas';
import { eagleSelectionQuerySchema } from '../eagle-selection/eagle-selection.schemas';
import { GroupOption, SortDirection, SortOption } from './board-query.constants';

export const boardSortSchema = z.object({
  field: z.enum(SortOption),
  direction: z.enum(SortDirection),
});

export const boardQuerySchema = eagleSelectionQuerySchema.extend({
  filters: boardFiltersSchema,
  groupBy: z.array(z.enum(GroupOption)),
  sort: boardSortSchema,
});
