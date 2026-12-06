import {
  GroupOption,
  isTimeCriticalFilterActive,
  type BoardCountQuery,
  type BoardQuery,
  type Filters,
  type Selection,
} from '@herd/contract';
import {
  AFFECTED_QUERY_TYPE,
  CHANGE_KIND,
  CHANGE_OPERATION,
} from '../../database/change-log/change-event.constants';
import type { ChangeEvent } from '../../database/change-log/change-event.types';
import { toSelectionKey } from './selection-keys.utils';
import {
  FILTER_FIELDS,
  FLAT_FIELD,
  GROUP_FIELDS,
  LABEL_SOURCE_TABLE,
  SORT_FIELDS,
} from './query-dependencies.constants';
import type { FlatField, LabelSourceTable, QueryDependencies } from './query-dependencies.types';

const flatFields: ReadonlySet<string> = new Set(Object.values(FLAT_FIELD));

export const getSelectionDependencyFields = (selection: Selection): Set<FlatField> => {
  const selectionFields = new Set<FlatField>([FLAT_FIELD.EAGLE_ID]);
  const selectsPresets = Boolean(selection.presetIds?.length);

  if (selectsPresets || selection.foxIds?.length) selectionFields.add(FLAT_FIELD.FOX_ID);
  if (selectsPresets || selection.owlIds?.length) selectionFields.add(FLAT_FIELD.FOX_OWL_ID);
  if (selectsPresets || selection.boarIds?.length) selectionFields.add(FLAT_FIELD.FOX_BOAR_ID);
  if (selection.wolfIds?.length) selectionFields.add(FLAT_FIELD.WOLF_IDS);
  if (selection.hawkIds?.length) selectionFields.add(FLAT_FIELD.HAWK_IDS);
  if (selection.elephantIds?.length) selectionFields.add(FLAT_FIELD.ELEPHANT_IDS);
  if (selection.campaignId !== undefined) selectionFields.add(FLAT_FIELD.CAMPAIGN_IDS);

  return selectionFields;
};

export const getGroupFields = (
  groupOption: GroupOption,
  selection: Selection,
): readonly [FlatField, ...FlatField[]] => {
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

export const getBoardDependencies = (query: BoardQuery): QueryDependencies => {
  const boardFields = getBoardRowFields(query);
  boardFields.add(SORT_FIELDS[query.sort.field]);

  let selectedLabelIdsBySourceTable: Map<LabelSourceTable, ReadonlySet<string>> | undefined;
  const addSelectedLabelIds = (sourceTable: LabelSourceTable, ids: readonly string[]): void => {
    selectedLabelIdsBySourceTable ??= new Map();
    selectedLabelIdsBySourceTable.set(sourceTable, new Set(ids));
  };

  for (const groupOption of query.groupBy) {
    for (const field of getGroupFields(groupOption, query.selection)) boardFields.add(field);
    if (groupOption === GroupOption.WOLF && query.selection.wolfIds?.length) {
      addSelectedLabelIds(LABEL_SOURCE_TABLE.WOLF, query.selection.wolfIds);
    }
    if (groupOption === GroupOption.HAWK && query.selection.hawkIds?.length) {
      addSelectedLabelIds(LABEL_SOURCE_TABLE.HAWK, query.selection.hawkIds);
    }
  }

  return { flatFields: boardFields, selectedLabelIdsBySourceTable, isFilterOptionsQuery: false };
};

export const doesChangeAffectQuery = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  switch (change.kind) {
    case CHANGE_KIND.SOURCE_ROW:
      return (
        (change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.BOARD) &&
          doesLabelChangeAffectQuery(change, queryDependencies)) ||
        (change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.FILTER_OPTIONS) &&
          queryDependencies.isFilterOptionsQuery)
      );
    case CHANGE_KIND.EAGLE:
      return (
        change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.BOARD) &&
        doesEagleChangeAffectQuery(change, queryDependencies)
      );
    case CHANGE_KIND.FINDER_SELECTION:
      return change.affectedQueryTypes.includes(AFFECTED_QUERY_TYPE.BOARD);
  }
};

const doesLabelChangeAffectQuery = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  switch (change.sourceTable) {
    case LABEL_SOURCE_TABLE.WOLF:
    case LABEL_SOURCE_TABLE.HAWK:
      return doesSelectedLabelChangeAffectQuery(change.sourceTable, change.changeKeys, queryDependencies);
    default:
      return true;
  }
};

const doesSelectedLabelChangeAffectQuery = (
  sourceTable: LabelSourceTable,
  changeKeys: readonly string[],
  queryDependencies: QueryDependencies,
): boolean => {
  const selectedLabelIds = queryDependencies.selectedLabelIdsBySourceTable?.get(sourceTable);
  if (!selectedLabelIds) return false;

  const sourceKeyPrefix = toSelectionKey(sourceTable, '');
  let hasSourceRowKey = false;

  for (const changeKey of changeKeys) {
    if (!changeKey.startsWith(sourceKeyPrefix)) continue;
    hasSourceRowKey = true;
    if (selectedLabelIds.has(changeKey.slice(sourceKeyPrefix.length))) return true;
  }
  return !hasSourceRowKey;
};

const doesEagleChangeAffectQuery = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  if (change.operation === CHANGE_OPERATION.DELETE || !change.changedFields) return true;

  return change.changedFields.some(
    (changedField) => !flatFields.has(changedField) || queryDependencies.flatFields.has(changedField as FlatField),
  );
};
