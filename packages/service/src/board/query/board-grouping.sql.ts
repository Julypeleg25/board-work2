import { GroupOption, SortDirection, SortOption } from '@herd/contract';
import type { Selection, Sort } from '@herd/contract';
import { getGroupFields } from './query-dependencies.utils';
import { GROUP_FIELDS, SORT_FIELDS } from './query-dependencies.constants';
import type { BoardRowSqlAlias } from './board-query.types';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { SELECTED_GROUP_LABEL_CTE_NAMES } from './board-query.constants';

export const buildEagleSortSql = (sort: Sort, alias: BoardRowSqlAlias = 'eagle_row'): string => {
  const sortDirection = sort.direction === SortDirection.DESC ? 'DESC' : 'ASC';

  if (sort.field === SortOption.EAGLE_ID) {
    return `${alias}.eagle_id ${sortDirection}`;
  }

  return `${alias}.${SORT_FIELDS[sort.field]} ${sortDirection} NULLS LAST, ${alias}.eagle_id ASC`;
};

const buildCombinedGroupNameSql = (namesColumn: string): string =>
  `NULLIF(array_to_string(${namesColumn}, ', '), '')`;

const buildSelectedGroupNameSql = (idsColumn: string, selectedLabelTable: string): string =>
  `(SELECT NULLIF(string_agg(DISTINCT selected_label.name, ', ' ORDER BY selected_label.name), '')
      FROM unnest(${idsColumn}) AS member(id) JOIN ${selectedLabelTable} selected_label ON selected_label.id = member.id)`;

export const buildGroupValueSql = (
  option: GroupOption,
  selection: Selection,
  sql: SqlParameterBinder,
): string => {
  const groupFields = getGroupFields(option, selection);
  switch (option) {
    case GroupOption.WOLF:
      return selection.wolfIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${groupFields[0]}`, SELECTED_GROUP_LABEL_CTE_NAMES.WOLF)
        : buildCombinedGroupNameSql(`eagle_row.${groupFields[0]}`);
    case GroupOption.HAWK:
      return selection.hawkIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${groupFields[0]}`, SELECTED_GROUP_LABEL_CTE_NAMES.HAWK)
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
