import type { BoardFilters } from '@herd/models';
import type { EagleBoardRowColumn } from '../../eagle-board-row/eagle-board-row.types';

type FilterColumnType = 'text' | 'int' | 'boolean';

export type ValueFilterColumn = readonly [keyof BoardFilters, EagleBoardRowColumn, FilterColumnType];

export type NullableFilterColumn = readonly [keyof BoardFilters, EagleBoardRowColumn];

export type LatestEventAtFilter = NonNullable<BoardFilters['latestEventAt']>;
