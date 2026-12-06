import type {
  BoardCountQuery,
  BoardQuery,
  Filters,
  PolygonPoint,
  Selection,
  SelectionQuery,
} from '../models/board-query';
import { isTimeCriticalFilterActive } from './board-query.utils';

export const normalizeBoardQuery = (query: BoardQuery): BoardQuery => {
  return {
    ...normalizeBoardCountQuery(query),
    groupBy: [...query.groupBy],
    sort: { ...query.sort },
  };
};

export const normalizeBoardCountQuery = (query: BoardCountQuery): BoardCountQuery => {
  return {
    ...normalizeSelectionQuery(query),
    filters: normalizeBoardFilters(query.filters),
  };
};

export const normalizeSelectionQuery = (query: SelectionQuery): SelectionQuery => ({
  herdEnvironment: query.herdEnvironment,
  selection: normalizeSelection(query.selection),
});

export const normalizeSelection = (selection: Selection): Selection => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(selection)) {
    if (Array.isArray(value)) {
      const ids = sortedUnique(value as readonly string[]);
      if (ids.length > 0) {
        result[key] = ids;
      }
    } else if (value !== undefined && value !== null) {
      result[key] = value;
    }
  }
  return result as Selection;
};

export const normalizeBoardFilters = (filters: Filters): Filters => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        continue;
      }
      if (key === 'polygons') {
        result[key] = (value as readonly (readonly PolygonPoint[])[]).map((polygon) =>
          polygon.map(normalizePolygonPoint),
        );
      } else {
        result[key] = ORDERED_FILTERS.has(key) ? value : [...new Set(value)].sort(compareValues);
      }
    } else {
      result[key] = value;
    }
  }
  if (result.onlyExistingSites !== true) delete result.onlyExistingSites;
  if (!isTimeCriticalFilterActive(filters)) delete result.isTimeCritical;
  return result as Filters;
};

const ORDERED_FILTERS: ReadonlySet<string> = new Set<keyof Filters>(['polygons', 'latestEventAt']);

const sortedUnique = (values: readonly string[]): string[] => {
  return [...new Set(values)].sort(compareValues);
};

const normalizePolygonPoint = (point: PolygonPoint): PolygonPoint => {
  return point.serialNumber == null
    ? { x: point.x, y: point.y }
    : { x: point.x, y: point.y, serialNumber: point.serialNumber };
};

const TYPE_ORDER = ['object', 'boolean', 'number', 'string'];

export type SortableScalar = null | boolean | number | string;

export const compareValues = (left: SortableScalar, right: SortableScalar): number => {
  const typeA = TYPE_ORDER.indexOf(typeof left);
  const typeB = TYPE_ORDER.indexOf(typeof right);
  if (typeA !== typeB) {
    return typeA - typeB;
  }
  if (left === right || left === null || right === null) {
    return left === right ? 0 : left === null ? -1 : 1;
  }
  return left < right ? -1 : 1;
};

export const stringifyWithSortedKeys = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    const serializedValue = JSON.stringify(value);
    if (serializedValue === undefined) {
      throw new TypeError('Cannot serialize an unsupported primitive as JSON');
    }
    return serializedValue;
  }
  if (Array.isArray(value)) {
    return `[${Array.from(value, stringifyWithSortedKeys).join(',')}]`;
  }
  const objectProperties: [string, unknown][] = Object.entries(value);
  const serializedProperties = objectProperties
    .filter(([, propertyValue]) => propertyValue !== undefined)
    .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0))
    .map(([key, propertyValue]) => `${JSON.stringify(key)}:${stringifyWithSortedKeys(propertyValue)}`);
  return `{${serializedProperties.join(',')}}`;
};
