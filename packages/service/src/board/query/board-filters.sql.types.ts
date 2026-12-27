import type { Filters } from '@herd/contract';
import type { FlatField } from './query-dependencies.types';

type FilterColumnType = 'text' | 'int' | 'boolean';

export type ValueFilterColumn = readonly [keyof Filters, FlatField, FilterColumnType];

export type NullableFilterColumn = readonly [keyof Filters, FlatField];
