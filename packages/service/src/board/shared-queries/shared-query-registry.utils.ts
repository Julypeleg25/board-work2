import {
  stringifyWithSortedKeys,
  type FilterOptions,
  type Selection,
  type SelectionQuery,
} from '@herd/contract';

export const countSelectionValues = (selection: Selection): number =>
  Object.values(selection).reduce<number>(
    (valueCount, fieldValue) => valueCount + (Array.isArray(fieldValue) ? fieldValue.length : 0),
    0,
  );

export const countFilterOptions = (filterOptions: FilterOptions): number =>
  Object.values(filterOptions).reduce((optionCount, options) => optionCount + options.length, 0);

export const serializeQuery = (query: SelectionQuery, selectionHash: string): string =>
  stringifyWithSortedKeys({ ...query, selection: selectionHash });
