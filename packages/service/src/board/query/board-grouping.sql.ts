import { GroupOption, SortDirection, SortOption } from '@herd/contract';
import type { Selection, Sort } from '@herd/contract';
import { getGroupFields } from './query-dependencies.utils';
import { GROUP_FIELDS, SORT_FIELDS } from './query-dependencies.constants';
import type { BoardRowAlias } from './board-query.types';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { SELECTED_GROUP_LABEL_TABLE } from './board-query.constants';

/** Eagle order within a leaf group: the requested field with nulls last in both directions, then ascending eagle ID. */
export const buildEagleSortSql = (sort: Sort, alias: BoardRowAlias = 'eagle_row'): string => {
  const sortDirection = sort.direction === SortDirection.DESC ? 'DESC' : 'ASC';

  if (sort.field === SortOption.EAGLE_ID) {
    return `${alias}.eagle_id ${sortDirection}`;
  }

  return `${alias}.${SORT_FIELDS[sort.field]} ${sortDirection} NULLS LAST, ${alias}.eagle_id ASC`;
};

/**
 * The value incremental board maintenance orders a member by, as JSON: null when the board sorts by eagle ID (the ID
 * is the value), microseconds since the epoch for the timestamp, the column itself otherwise.
 */
export const buildSortValueSql = (sort: Sort): string => {
  if (sort.field === SortOption.EAGLE_ID) return 'NULL';
  const column = `eagle_row.${SORT_FIELDS[sort.field]}`;

  return sort.field === SortOption.LATEST_EVENT_AT
    ? `(extract(epoch FROM ${column}) * 1000000)::bigint`
    : column;
};

/**
 * One label from a stored names array; an empty array (or only empty names) is a null group. Wolf, hawk and elephant
 * names are stored sorted and distinct; hornet trumpets are stored one per hornet in ID order, so a shared trumpet
 * repeats.
 */
const buildCombinedGroupNameSql = (namesColumn: string): string =>
  `NULLIF(array_to_string(${namesColumn}, ', '), '')`;

/** The sorted, distinct names of the selected wolves/hawks among a row's IDs, read from the statement's label table. */
const buildSelectedGroupNameSql = (idsColumn: string, selectedLabelTable: string): string =>
  `(SELECT NULLIF(string_agg(DISTINCT selected_label.name, ', ' ORDER BY selected_label.name), '')
      FROM unnest(${idsColumn}) AS member(id) JOIN ${selectedLabelTable} selected_label ON selected_label.id = member.id)`;

/**
 * A row's group key. Selected wolf/hawk names are read from their source rows within the same database query; only
 * directly selected boar IDs (not preset-expanded ones) restrict the boar label.
 */
export const buildGroupValueSql = (
  option: GroupOption,
  selection: Selection,
  sql: SqlParameterBinder,
): string => {
  const groupFields = getGroupFields(option, selection);
  switch (option) {
    case GroupOption.WOLF:
      return selection.wolfIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${groupFields[0]}`, SELECTED_GROUP_LABEL_TABLE.WOLF)
        : buildCombinedGroupNameSql(`eagle_row.${groupFields[0]}`);
    case GroupOption.HAWK:
      return selection.hawkIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${groupFields[0]}`, SELECTED_GROUP_LABEL_TABLE.HAWK)
        : buildCombinedGroupNameSql(`eagle_row.${groupFields[0]}`);
    case GroupOption.BOAR: {
      const [membershipField, nameField] = GROUP_FIELDS[option];
      const selectedBoarIds = selection.boarIds;
      const boarNameSql = `NULLIF(eagle_row.${nameField}, '')`;

      if (!selectedBoarIds?.length) return boarNameSql;

      return `CASE WHEN eagle_row.${membershipField} = ANY(${sql.bind(selectedBoarIds)}::text[]) THEN ${boarNameSql} END`;
    }
    case GroupOption.HORNET:
    case GroupOption.ELEPHANT_IDS:
      return buildCombinedGroupNameSql(`eagle_row.${groupFields[0]}`);
    case GroupOption.GROVE_RANK_FILTER:
      return `eagle_row.${groupFields[0]}::text`;
    default:
      return `eagle_row.${groupFields[0]}`;
  }
};
