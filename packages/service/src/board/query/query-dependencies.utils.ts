import {
  GroupOption,
  isTimeCriticalFilterActive,
  type BoardCountQuery,
  type BoardQuery,
  type Filters,
  type Selection,
} from '@herd/contract';
import { CHANGE_KIND, QUERY_IMPACT } from '../../database/change-log/change-event.constants';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import { hasQueryImpact } from '../../database/change-log/change-event.utils';
import { SELECTION_KEY_PREFIX } from './selection-keys.constants';
import { toSelectionKeys } from './selection-keys.utils';
import {
  FILTER_FIELDS,
  FLAT_FIELD,
  GROUP_FIELDS,
  LABEL_SOURCE_TABLE,
  SORT_FIELDS,
} from './query-dependencies.constants';
import type { FlatField, GroupFields, QueryDependencies } from './query-dependencies.types';

const getSelectionDependencyFields = (selection: Selection): Set<FlatField> => {
  const selectionFields = new Set<FlatField>([FLAT_FIELD.EAGLE_ID]);
  const hasPresetIds = Boolean(selection.presetIds?.length);

  if (hasPresetIds || selection.foxIds?.length) selectionFields.add(FLAT_FIELD.FOX_ID);
  if (hasPresetIds || selection.owlIds?.length) selectionFields.add(FLAT_FIELD.FOX_OWL_ID);
  if (hasPresetIds || selection.boarIds?.length) selectionFields.add(FLAT_FIELD.FOX_BOAR_ID);
  if (selection.wolfIds?.length) selectionFields.add(FLAT_FIELD.WOLF_IDS);
  if (selection.hawkIds?.length) selectionFields.add(FLAT_FIELD.HAWK_IDS);
  if (selection.elephantIds?.length) selectionFields.add(FLAT_FIELD.ELEPHANT_IDS);
  if (selection.campaignId !== undefined) selectionFields.add(FLAT_FIELD.CAMPAIGN_IDS);

  return selectionFields;
};

export const getGroupFields = (groupOption: GroupOption, selection: Selection): GroupFields => {
  switch (groupOption) {
    case GroupOption.WOLF:
      return selection.wolfIds?.length ? [FLAT_FIELD.WOLF_IDS] : [FLAT_FIELD.WOLF_NAMES];
    case GroupOption.HAWK:
      return selection.hawkIds?.length ? [FLAT_FIELD.HAWK_IDS] : [FLAT_FIELD.HAWK_NAMES];
    case GroupOption.BOAR:
      return selection.boarIds?.length ? GROUP_FIELDS[groupOption] : [FLAT_FIELD.BOAR_NAME];
    default:
      return GROUP_FIELDS[groupOption];
  }
};

const isFilterActive = (filters: Filters, filter: keyof Filters): boolean => {
  if (filter === 'onlyExistingSites') return filters.onlyExistingSites === true;
  if (filter === 'isTimeCritical') return isTimeCriticalFilterActive(filters);

  const filterValue = filters[filter];

  return filterValue !== undefined && !(Array.isArray(filterValue) && filterValue.length === 0);
};

const getBoardRowFields = (query: BoardCountQuery): Set<FlatField> => {
  const boardRowFields = getSelectionDependencyFields(query.selection);
  boardRowFields.add(FLAT_FIELD.MOOSE_ID);

  for (const filter of Object.keys(FILTER_FIELDS) as (keyof Filters)[]) {
    if (!isFilterActive(query.filters, filter)) continue;
    for (const field of FILTER_FIELDS[filter]) boardRowFields.add(field);
  }

  return boardRowFields;
};

export const getCountDependencies = (query: BoardCountQuery): QueryDependencies => ({
  flatFields: getBoardRowFields(query),
  isFilterOptionsQuery: false,
});

export const getFilterOptionsDependencies = (selection: Selection): QueryDependencies => {
  const filterOptionsFields = getSelectionDependencyFields(selection);
  filterOptionsFields.add(FLAT_FIELD.OTTER_ID);
  filterOptionsFields.add(FLAT_FIELD.FANG);
  filterOptionsFields.add(FLAT_FIELD.TANGLE);
  filterOptionsFields.add(FLAT_FIELD.TANGLE_REASON);

  return { flatFields: filterOptionsFields, isFilterOptionsQuery: true };
};

const getSelectedLabelKeys = ({ groupBy, selection }: BoardQuery): Set<string> =>
  new Set([
    ...(groupBy.includes(GroupOption.WOLF)
      ? toSelectionKeys(SELECTION_KEY_PREFIX.WOLF, selection.wolfIds)
      : []),
    ...(groupBy.includes(GroupOption.HAWK)
      ? toSelectionKeys(SELECTION_KEY_PREFIX.HAWK, selection.hawkIds)
      : []),
  ]);

export const getBoardDependencies = (query: BoardQuery): QueryDependencies => {
  const boardFields = getBoardRowFields(query);
  boardFields.add(SORT_FIELDS[query.sort.field]);

  for (const groupOption of query.groupBy) {
    for (const field of getGroupFields(groupOption, query.selection)) boardFields.add(field);
  }

  return {
    flatFields: boardFields,
    selectedLabelKeys: getSelectedLabelKeys(query),
    isFilterOptionsQuery: false,
  };
};

const isQueryImpactedBySourceRowChange = (
  change: ChangeEvent,
  queryDependencies: QueryDependencies,
): boolean => {
  const { sourceTable } = change;
  if (sourceTable !== LABEL_SOURCE_TABLE.WOLF && sourceTable !== LABEL_SOURCE_TABLE.HAWK) return true;

  const { selectedLabelKeys } = queryDependencies;
  if (!selectedLabelKeys) return false;

  return change.changeKeys.some((changeKey) => selectedLabelKeys.has(changeKey));
};

const isQueryImpactedByEagleChange = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  if (!change.changedFields) return true;

  return change.changedFields.some((changedField) =>
    queryDependencies.flatFields.has(changedField as FlatField),
  );
};

export const isQueryImpactedByChange = (
  change: ChangeEvent,
  queryDependencies: QueryDependencies,
): boolean => {
  switch (change.kind) {
    case CHANGE_KIND.SOURCE_ROW:
      return (
        (hasQueryImpact(change, QUERY_IMPACT.BOARD) &&
          isQueryImpactedBySourceRowChange(change, queryDependencies)) ||
        (hasQueryImpact(change, QUERY_IMPACT.FILTER_OPTIONS) && queryDependencies.isFilterOptionsQuery)
      );
    case CHANGE_KIND.EAGLE:
      return (
        hasQueryImpact(change, QUERY_IMPACT.BOARD) && isQueryImpactedByEagleChange(change, queryDependencies)
      );
    case CHANGE_KIND.FINDER_SELECTION:
      return hasQueryImpact(change, QUERY_IMPACT.BOARD);
    default:
      return false;
  }
};
