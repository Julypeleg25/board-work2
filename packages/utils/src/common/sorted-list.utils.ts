import type { ListItem } from './sorted-list.types';

const compareItems = (left: ListItem, right: ListItem): number => {
  if (left === right) return 0;
  if (left === null) return -1;
  if (right === null) return 1;

  return left < right ? -1 : 1;
};

export const toSortedUniqueList = <Item extends ListItem>(
  items: readonly Item[] | undefined,
): Item[] | undefined => (items?.length ? [...new Set(items)].sort(compareItems) : undefined);
