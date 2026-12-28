import { GroupOption, SortDirection, SortOption } from '@herd/models';
import type { EagleSelection, BoardSort } from '@herd/models';
import { FLAT_FIELD, GROUP_FIELDS, SORT_FIELDS } from '../query-dependencies/query-dependencies.constants';
import type { SqlParameterBinder } from '../../database/sql-parameters';
import { GROUP_LABEL_QUERY_NAMES } from '../query/board-query.constants';

export const buildEagleSortSql = (sort: BoardSort): string => {
  const sortDirection = sort.direction === SortDirection.DESC ? 'DESC' : 'ASC';

  if (sort.field === SortOption.EAGLE_ID) {
    return `board_row.${FLAT_FIELD.EAGLE_ID} ${sortDirection}`;
  }

  return `board_row.${SORT_FIELDS[sort.field]} ${sortDirection} NULLS LAST, board_row.${FLAT_FIELD.EAGLE_ID} ASC`;
};

const buildGroupNameSql = (namesColumn: string): string =>
  `NULLIF(array_to_string(${namesColumn}, ', '), '')`;

const buildSelectedGroupNameSql = (idsColumn: string, groupLabelQueryName: string): string =>
  `(SELECT NULLIF(string_agg(DISTINCT selected_label.name, ', ' ORDER BY selected_label.name), '')
      FROM unnest(${idsColumn}) AS member(id) JOIN ${groupLabelQueryName} selected_label ON selected_label.id = member.id)`;

export const buildGroupKeySql = (
  option: GroupOption,
  selection: EagleSelection,
  parameters: SqlParameterBinder,
): string => {
  switch (option) {
    case GroupOption.WOLF:
      return selection.wolfIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${FLAT_FIELD.WOLF_IDS}`, GROUP_LABEL_QUERY_NAMES.WOLF)
        : buildGroupNameSql(`eagle_row.${FLAT_FIELD.WOLF_NAMES}`);
    case GroupOption.HAWK:
      return selection.hawkIds?.length
        ? buildSelectedGroupNameSql(`eagle_row.${FLAT_FIELD.HAWK_IDS}`, GROUP_LABEL_QUERY_NAMES.HAWK)
        : buildGroupNameSql(`eagle_row.${FLAT_FIELD.HAWK_NAMES}`);
    case GroupOption.BOAR: {
      const selectedBoarIds = selection.boarIds;
      const boarNameSql = `NULLIF(eagle_row.${FLAT_FIELD.BOAR_NAME}, '')`;

      if (!selectedBoarIds?.length) return boarNameSql;

      return `CASE WHEN eagle_row.${FLAT_FIELD.FOX_BOAR_ID} = ANY(${parameters.bind(selectedBoarIds)}::text[]) THEN ${boarNameSql} END`;
    }
    case GroupOption.HORNET:
      return buildGroupNameSql(`eagle_row.${FLAT_FIELD.HORNET_TRUMPETS}`);
    case GroupOption.ELEPHANT_IDS:
      return buildGroupNameSql(`eagle_row.${FLAT_FIELD.ELEPHANT_CALL_SIGNS}`);
    case GroupOption.GROVE_RANK_FILTER:
      return `eagle_row.${FLAT_FIELD.GROVE_RANK}::text`;
    default: {
      const [groupColumn] = GROUP_FIELDS[option];

      return `eagle_row.${groupColumn}`;
    }
  }
};
