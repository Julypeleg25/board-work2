import {
  GroupOption,
  type BoardCountQuery,
  type BoardQuery,
  type BoardFilters,
  type EagleSelection,
} from '@herd/models';
import { isTimeCriticalFilterActive } from '@herd/utils';
import { CHANGE_KIND, QUERY_IMPACT } from '../../database/change-log/change-event.constants';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import { hasQueryImpact } from '../../database/change-log/change-event.utils';
import { EAGLE_SELECTION_KEY_PREFIX } from '../../eagle-selection/eagle-selection-keys.constants';
import { toEagleSelectionKeys } from '../../eagle-selection/eagle-selection-keys.utils';
import {
  FILTER_FIELDS,
  FLAT_FIELD,
  GROUP_FIELDS,
  LABEL_SOURCE_TABLE,
  SORT_FIELDS,
} from './query-dependencies.constants';
import type { FlatField, GroupFields, QueryDependencies } from './query-dependencies.types';

const getEagleSelectionFields = (selection: EagleSelection): Set<FlatField> => {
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

export const getGroupFields = (groupOption: GroupOption, selection: EagleSelection): GroupFields => {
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

const isFilterActive = (filters: BoardFilters, filter: keyof BoardFilters): boolean => {
  if (filter === 'onlyExistingSites') return filters.onlyExistingSites === true;
  if (filter === 'isTimeCritical') return isTimeCriticalFilterActive(filters);

  const filterValue = filters[filter];

  return filterValue !== undefined && !(Array.isArray(filterValue) && filterValue.length === 0);
};

const getBoardEagleFields = (query: BoardCountQuery): Set<FlatField> => {
  const boardEagleFields = getEagleSelectionFields(query.selection);
  boardEagleFields.add(FLAT_FIELD.MOOSE_ID);

  for (const filter of Object.keys(FILTER_FIELDS) as (keyof BoardFilters)[]) {
    if (!isFilterActive(query.filters, filter)) continue;
    for (const field of FILTER_FIELDS[filter]) boardEagleFields.add(field);
  }

  return boardEagleFields;
};

export const getCountQueryDependencies = (query: BoardCountQuery): QueryDependencies => ({
  flatFields: getBoardEagleFields(query),
  isFilterOptionsQuery: false,
});

export const getFilterOptionsQueryDependencies = (selection: EagleSelection): QueryDependencies => {
  const filterOptionsFields = getEagleSelectionFields(selection);
  filterOptionsFields.add(FLAT_FIELD.OTTER_ID);
  filterOptionsFields.add(FLAT_FIELD.FANG);
  filterOptionsFields.add(FLAT_FIELD.TANGLE);
  filterOptionsFields.add(FLAT_FIELD.TANGLE_REASON);

  return { flatFields: filterOptionsFields, isFilterOptionsQuery: true };
};

const getSelectedLabelKeys = ({ groupBy, selection }: BoardQuery): Set<string> =>
  new Set([
    ...(groupBy.includes(GroupOption.WOLF)
      ? toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.WOLF, selection.wolfIds)
      : []),
    ...(groupBy.includes(GroupOption.HAWK)
      ? toEagleSelectionKeys(EAGLE_SELECTION_KEY_PREFIX.HAWK, selection.hawkIds)
      : []),
  ]);

export const getBoardQueryDependencies = (query: BoardQuery): QueryDependencies => {
  const boardFields = getBoardEagleFields(query);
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

const isFilterOptionsChange = (change: ChangeEvent): boolean =>
  change.kind === CHANGE_KIND.SOURCE_ROW && hasQueryImpact(change, QUERY_IMPACT.FILTER_OPTIONS);

export const isQueryImpactedByChange = (
  change: ChangeEvent,
  queryDependencies: QueryDependencies,
): boolean => {
  if (isFilterOptionsChange(change) && queryDependencies.isFilterOptionsQuery) return true;
  if (!hasQueryImpact(change, QUERY_IMPACT.BOARD)) return false;

  switch (change.kind) {
    case CHANGE_KIND.SOURCE_ROW:
      return isQueryImpactedBySourceRowChange(change, queryDependencies);
    case CHANGE_KIND.EAGLE:
      return isQueryImpactedByEagleChange(change, queryDependencies);
    case CHANGE_KIND.FINDER_SELECTION:
      return true;
    default:
      return false;
  }
};
