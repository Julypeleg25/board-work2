import {
  BOARD_ROW_COLUMNS,
  GroupOption,
  isTimeCriticalFilterActive,
  type BoardCountQuery,
  type BoardQuery,
  type Filters,
  type Selection,
} from '@herd/contract';
import {
  AFFECTED_RESULT,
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

/** Fields that decide whether a row belongs to the selection. Presets can expand to foxes, owls and boars. */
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

/** The fields a group label is computed from; groups of selected wolves/hawks/boars read IDs, not stored names. */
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

/** Fields of the row conditions boards and counts share: selection, moose reference and active filters. */
const getBoardRowFields = (query: BoardCountQuery): Set<FlatField> => {
  const boardRowFields = getSelectionDependencyFields(query.selection);
  // Boards and counts include only rows with a moose reference; whether that moose exists is a separate filter.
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

/**
 * Filter options read the selected rows before any moose or scalar filter: their membership and the otter, fang,
 * tangle and tangle-reason columns. Otter names and existence, and the wolf, hawk and boar rows they list, are read
 * from the source tables and followed through FILTER_OPTIONS events.
 */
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

/**
 * A board whose rows are sent to the client: a change to any sent column matters, whatever the client groups or
 * sorts by, and so do the names of the selected wolves and hawks.
 */
export const getBoardRowsDependencies = (query: BoardCountQuery): QueryDependencies => {
  const boardFields = getBoardRowFields(query);
  for (const column of BOARD_ROW_COLUMNS) boardFields.add(column);

  let selectedLabelIdsBySourceTable: Map<LabelSourceTable, ReadonlySet<string>> | undefined;
  if (query.selection.wolfIds?.length) {
    (selectedLabelIdsBySourceTable ??= new Map()).set(LABEL_SOURCE_TABLE.WOLF, new Set(query.selection.wolfIds));
  }
  if (query.selection.hawkIds?.length) {
    (selectedLabelIdsBySourceTable ??= new Map()).set(LABEL_SOURCE_TABLE.HAWK, new Set(query.selection.hawkIds));
  }

  return { flatFields: boardFields, selectedLabelIdsBySourceTable, isFilterOptionsQuery: false };
};

/**
 * Whether a recorded update whose selection keys already matched the query can change its result. Updates naming
 * unknown fields, or without field details, are treated as relevant. BOARD updates concern
 * every query kind; FILTER_OPTIONS updates concern filter-options queries only.
 */
export const doesChangeAffectQuery = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  switch (change.kind) {
    case CHANGE_KIND.SOURCE_ROW:
      return (
        (change.affectedResults.includes(AFFECTED_RESULT.BOARD) &&
          doesLabelChangeAffectQuery(change, queryDependencies)) ||
        (change.affectedResults.includes(AFFECTED_RESULT.FILTER_OPTIONS) &&
          queryDependencies.isFilterOptionsQuery)
      );
    case CHANGE_KIND.EAGLE:
      return (
        change.affectedResults.includes(AFFECTED_RESULT.BOARD) &&
        doesEagleChangeAffectQuery(change, queryDependencies)
      );
    // A preset's contents changed: its expansion must be read again.
    case CHANGE_KIND.FINDER_SELECTION:
      return change.affectedResults.includes(AFFECTED_RESULT.BOARD);
  }
};

/** BOARD source-row events come from wolf/hawk labels; another table, from a newer database, is treated as relevant. */
const doesLabelChangeAffectQuery = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  switch (change.sourceTable) {
    case LABEL_SOURCE_TABLE.WOLF:
    case LABEL_SOURCE_TABLE.HAWK:
      return doesSelectedLabelChangeAffectQuery(change.sourceTable, change.changeKeys, queryDependencies);
    default:
      return true;
  }
};

/**
 * A wolf/hawk name change matters only to a query that shows that row's name as a selected label. The change already
 * matched one of the query's keys, so its keys are not empty.
 */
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
  // An event without a key of this table cannot be narrowed down.
  return !hasSourceRowKey;
};

/**
 * The flat-row refresh records changed fields for updates only: an inserted row has none. Deletes and events without
 * changed fields can change which rows belong.
 */
const doesEagleChangeAffectQuery = (change: ChangeEvent, queryDependencies: QueryDependencies): boolean => {
  if (change.operation === CHANGE_OPERATION.DELETE || !change.changedFields) return true;

  return change.changedFields.some(
    (changedField) => !flatFields.has(changedField) || queryDependencies.flatFields.has(changedField as FlatField),
  );
};
