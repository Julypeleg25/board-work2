import type { z } from 'zod';
import type { boardQuerySchema, boardSortSchema } from './board-query.schemas';

export type BoardSort = z.output<typeof boardSortSchema>;

export type BoardQuery = z.output<typeof boardQuerySchema>;

export type BoardCountQuery = Pick<BoardQuery, 'herdEnvironment' | 'selection' | 'filters'>;
