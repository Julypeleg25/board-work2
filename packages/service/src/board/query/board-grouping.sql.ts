import { GroupOption, SortDirection, SortOption } from '@herd/contract';
import type { Selection, Sort } from '@herd/contract';
import { FLAT_FIELD, GROUP_FIELDS, SORT_FIELDS } from './query-dependencies.constants';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { SELECTED_GROUP_LABEL_CTE_NAMES } from './board-query.constants';

export const buildEagleSortSql = (sort: Sort): string => {
  const sortDirection = sort.direction === SortDirection.DESC ? 'DESC' : 'ASC';

  if (sort.field === SortOption.EAGLE_ID) {
    return `board_row.eagle_id ${sortDirection}`;
  }

  return `board_row.${SORT_FIELDS[sort.field]} ${sortDirection} NULLS LAST, board_row.eagle_id ASC`;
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
  switch (option) {
    case GroupOption.WOLF:
      return selection.wolfIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${FLAT_FIELD.WOLF_IDS}`, SELECTED_GROUP_LABEL_CTE_NAMES.WOLF)
        : buildCombinedGroupNameSql(`eagle_row.${FLAT_FIELD.WOLF_NAMES}`);
    case GroupOption.HAWK:
      return selection.hawkIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${FLAT_FIELD.HAWK_IDS}`, SELECTED_GROUP_LABEL_CTE_NAMES.HAWK)
        : buildCombinedGroupNameSql(`eagle_row.${FLAT_FIELD.HAWK_NAMES}`);
    case GroupOption.BOAR: {
      const selectedBoarIds = selection.boarIds;
      const boarNameSql = `NULLIF(eagle_row.${FLAT_FIELD.BOAR_NAME}, '')`;

      if (!selectedBoarIds?.length) return boarNameSql;

      return `CASE WHEN eagle_row.${FLAT_FIELD.FOX_BOAR_ID} = ANY(${sql.bind(selectedBoarIds)}::text[]) THEN ${boarNameSql} END`;
    }
    case GroupOption.HORNET:
      return buildCombinedGroupNameSql(`eagle_row.${FLAT_FIELD.HORNET_TRUMPETS}`);
    case GroupOption.ELEPHANT_IDS:
      return buildCombinedGroupNameSql(`eagle_row.${FLAT_FIELD.ELEPHANT_CALL_SIGNS}`);
    case GroupOption.GROVE_RANK_FILTER:
      return `eagle_row.${FLAT_FIELD.GROVE_RANK}::text`;
    default: {
      const [groupColumn] = GROUP_FIELDS[option];

      return `eagle_row.${groupColumn}`;
    }
  }
};
