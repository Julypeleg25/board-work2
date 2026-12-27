import type { BoardCountQuery, BoardQuery, Filters, Selection, SelectionQuery } from '../models/board-query';
import { omitAbsentFields } from './optional-fields.utils';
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

const TYPE_ORDER = ['object', 'boolean', 'number', 'string'];

type SortableScalar = null | boolean | number | string;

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

const toSortedUniqueList = <Item extends SortableScalar>(
  values: readonly Item[] | undefined,
): Item[] | undefined => (values?.length ? [...new Set(values)].sort(compareValues) : undefined);

export const normalizeSelection = (selection: Selection): Selection =>
  omitAbsentFields({
    foxIds: toSortedUniqueList(selection.foxIds),
    owlIds: toSortedUniqueList(selection.owlIds),
    boarIds: toSortedUniqueList(selection.boarIds),
    presetIds: toSortedUniqueList(selection.presetIds),
    wolfIds: toSortedUniqueList(selection.wolfIds),
    hawkIds: toSortedUniqueList(selection.hawkIds),
    eagleIds: toSortedUniqueList(selection.eagleIds),
    elephantIds: toSortedUniqueList(selection.elephantIds),
    campaignId: selection.campaignId,
  } satisfies Record<keyof Selection, unknown>);

export const normalizeBoardFilters = (filters: Filters): Filters =>
  omitAbsentFields({
    roleAndStep: toSortedUniqueList(filters.roleAndStep),
    groveRankOptions: toSortedUniqueList(filters.groveRankOptions),
    isGrazingOptions: toSortedUniqueList(filters.isGrazingOptions),
    tetherStatus: toSortedUniqueList(filters.tetherStatus),
    chosenWolvesStatus: toSortedUniqueList(filters.chosenWolvesStatus),
    otterId: toSortedUniqueList(filters.otterId),
    reserveRank: toSortedUniqueList(filters.reserveRank),
    fang: toSortedUniqueList(filters.fang),
    tangle: toSortedUniqueList(filters.tangle),
    tangleReason: toSortedUniqueList(filters.tangleReason),
    isAlternative: filters.isAlternative,
    isTimeCritical: isTimeCriticalFilterActive(filters) ? filters.isTimeCritical : undefined,
    latestEventAt: filters.latestEventAt,
    remark: filters.remark,
    clan: filters.clan,
    policy: filters.policy,
    hornet: toSortedUniqueList(filters.hornet),
    approvalA: toSortedUniqueList(filters.approvalA),
    approvalB: toSortedUniqueList(filters.approvalB),
    approvalC: toSortedUniqueList(filters.approvalC),
    method: toSortedUniqueList(filters.method),
    coordinationStatus: toSortedUniqueList(filters.coordinationStatus),
    huntStatus: toSortedUniqueList(filters.huntStatus),
    polygons: filters.polygons?.length ? filters.polygons : undefined,
    onlyExistingSites: filters.onlyExistingSites || undefined,
    mooseCodes: toSortedUniqueList(filters.mooseCodes),
    hasPartner: filters.hasPartner,
    isPrevented: toSortedUniqueList(filters.isPrevented),
    wolfFilter: toSortedUniqueList(filters.wolfFilter),
    hawkFilter: toSortedUniqueList(filters.hawkFilter),
    boarFilter: toSortedUniqueList(filters.boarFilter),
  } satisfies Record<keyof Filters, unknown>);

export const stringifyWithSortedKeys = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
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
