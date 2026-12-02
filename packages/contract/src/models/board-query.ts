import type { z } from 'zod';
import type {
  boardQuerySchema,
  filtersSchema,
  polygonPointSchema,
  selectionQuerySchema,
  selectionSchema,
  sortSchema,
} from '../validation/board-query.schemas';

/** Query lists may be shared and frozen; object fields keep their existing update semantics. */
export type QueryWithReadonlyLists<Value> = Value extends readonly (infer Item)[]
  ? readonly QueryWithReadonlyLists<Item>[]
  : Value extends object
    ? { [Field in keyof Value]: QueryWithReadonlyLists<Value[Field]> }
    : Value;

/** preset and campaign families combine with OR; explicit IDs and campaignId further restrict the result. */
export type Selection = QueryWithReadonlyLists<z.output<typeof selectionSchema>>;

/**
 * A selection with its herdEnvironment context: the common part of filter-options, count and board queries. It carries no
 * filters, grouping or sort.
 */
export type SelectionQuery = QueryWithReadonlyLists<z.output<typeof selectionQuerySchema>>;

/** One polygon corner; when the first corner has `serialNumber`, corners are ordered by it. */
export type PolygonPoint = z.output<typeof polygonPointSchema>;

/**
 * The Herd board's board filters, AND-ed, with the Herd board's semantics .
 * Absent or empty means "no filter". Fields use the shared Herd board vocabulary.
 */
export type Filters = QueryWithReadonlyLists<z.output<typeof filtersSchema>>;

export type Sort = z.output<typeof sortSchema>;

/** Everything that determines a board's result. Board identity and labels are deliberately absent. */
export type BoardQuery = QueryWithReadonlyLists<z.output<typeof boardQuerySchema>>;

/**
 * What a closed (saved) board keeps watching: the exact total only. Sort and grouping do not change the
 * total, so every board with the same herdEnvironment, selection and filters shares one count.
 */
export type BoardCountQuery = Pick<BoardQuery, 'herdEnvironment' | 'selection' | 'filters'>;
