import { z } from 'zod';
import { boardFiltersSchema } from '../board-filters/board-filters.schemas';
import { eagleSelectionQuerySchema } from '../eagle-selection/eagle-selection.schemas';
import { GroupOption, SortDirection, SortOption } from './board-query.constants';

const groupBySchema = z
  .array(z.enum(GroupOption))
  .refine(
    (options) => new Set(options).size === options.length,
    'groupBy must not repeat a grouping dimension',
  );

export const boardSortSchema = z.object({
  field: z.enum(SortOption),
  direction: z.enum(SortDirection),
});

export const boardQuerySchema = eagleSelectionQuerySchema.extend({
  filters: boardFiltersSchema,
  groupBy: groupBySchema,
  sort: boardSortSchema,
});
