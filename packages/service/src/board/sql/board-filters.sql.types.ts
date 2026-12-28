import type { BoardFilters } from '@herd/models';
import type { FlatField } from '../query-dependencies/query-dependencies.types';

type FilterColumnType = 'text' | 'int' | 'boolean';

export type ValueFilterColumn = readonly [keyof BoardFilters, FlatField, FilterColumnType];

export type NullableFilterColumn = readonly [keyof BoardFilters, FlatField];

export type LatestEventAtFilter = NonNullable<BoardFilters['latestEventAt']>;
