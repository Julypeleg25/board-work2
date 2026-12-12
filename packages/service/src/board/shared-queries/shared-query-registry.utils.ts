import { stringifyWithSortedKeys, type SelectionQuery } from '@herd/contract';

export const countListItems = (value: object): number =>
  Object.values(value).reduce<number>(
    (itemCount, fieldValue) => itemCount + (Array.isArray(fieldValue) ? fieldValue.length : 0),
    0,
  );

export const serializeQuery = (query: SelectionQuery, selectionHash: string): string =>
  stringifyWithSortedKeys({ ...query, selection: selectionHash });
