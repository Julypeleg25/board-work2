import type { z } from 'zod';
import type {
  boardQuerySchema,
  filtersSchema,
  polygonPointSchema,
  selectionQuerySchema,
  selectionSchema,
  sortSchema,
} from '../validation/board-query.schemas';

type QueryWithReadonlyLists<Value> = Value extends readonly (infer Item)[]
  ? readonly QueryWithReadonlyLists<Item>[]
  : Value extends object
    ? { [Field in keyof Value]: QueryWithReadonlyLists<Value[Field]> }
    : Value;

export type Selection = QueryWithReadonlyLists<z.output<typeof selectionSchema>>;

export type SelectionQuery = QueryWithReadonlyLists<z.output<typeof selectionQuerySchema>>;

export type PolygonPoint = z.output<typeof polygonPointSchema>;

export type Filters = QueryWithReadonlyLists<z.output<typeof filtersSchema>>;

export type Sort = z.output<typeof sortSchema>;

export type BoardQuery = QueryWithReadonlyLists<z.output<typeof boardQuerySchema>>;

export type BoardCountQuery = Pick<BoardQuery, 'herdEnvironment' | 'selection' | 'filters'>;

export interface FiltersWithTimeCritical extends Filters {
  readonly isTimeCritical: boolean;
}

export type PresentFields<Value> = { [Field in keyof Value]?: NonNullable<Value[Field]> };
