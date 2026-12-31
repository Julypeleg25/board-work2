import type { z } from 'zod';
import type { boardFiltersSchema, polygonPointSchema } from './board-filters.schemas';

export type BoardFilters = z.output<typeof boardFiltersSchema>;

export type BoardFiltersInput = z.input<typeof boardFiltersSchema>;

export type PolygonPoint = z.output<typeof polygonPointSchema>;
