import type { QueryListValue } from './sorted-list.types';

export const compareListValues = (left: QueryListValue, right: QueryListValue): number => {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;

  return left < right ? -1 : 1;
};

export const toSortedUniqueList = <Value extends QueryListValue>(
  values: readonly Value[] | undefined,
): Value[] | undefined => (values?.length ? [...new Set(values)].sort(compareListValues) : undefined);
