import { ROOT_GROUP_ID, type BoardResult, type GroupOption } from '@herd/contract';
import { MAX_BOARD_RESULT_ITEMS } from './board-query.constants';
import type { BoardGroupBuildState, BoardRowsResult } from './board-query.types';
import { getFullGroupCountColumnName, getGroupKeyColumnName } from './board-query.utils';

type GroupsById = Record<string, BoardGroupBuildState>;

const NULL_GROUP_VALUE = '~';
const ENCODED_TILDE = '%7E';

export const buildChildGroupId = (
  parentGroupId: string,
  groupOption: GroupOption,
  groupValue: string | null,
): string => {
  const encodedValue =
    groupValue === null ? NULL_GROUP_VALUE : encodeURIComponent(groupValue).replaceAll('~', ENCODED_TILDE);
  const groupSegment = `${groupOption}=${encodedValue}`;

  return parentGroupId === ROOT_GROUP_ID ? groupSegment : `${parentGroupId}/${groupSegment}`;
};

const addGroup = (
  groups: GroupsById,
  siblingGroupIds: string[],
  groupLevel: Pick<BoardGroupBuildState, 'parentId' | 'depth' | 'option' | 'key' | 'fullEagleCount'>,
): BoardGroupBuildState => {
  const groupId = buildChildGroupId(groupLevel.parentId, groupLevel.option, groupLevel.key);
  const newGroup: BoardGroupBuildState = {
    id: groupId,
    ...groupLevel,
    eagleCount: 0,
    childIds: [],
    eagleIds: [],
  };
  groups[groupId] = newGroup;
  siblingGroupIds.push(groupId);

  return newGroup;
};

export const buildBoardTree = (
  { total, rows }: BoardRowsResult,
  groupBy: readonly GroupOption[],
): BoardResult => {
  const groupColumns = groupBy.map((option, depth) => ({
    option,
    depth,
    keyColumn: getGroupKeyColumnName(depth),
    fullEagleCountColumn: getFullGroupCountColumnName(depth),
  }));
  const groups: GroupsById = {};
  const rootGroupIds: string[] = [];
  const ungroupedEagleIds: string[] = [];
  const previousGroupPath: BoardGroupBuildState[] = [];

  for (const row of rows) {
    let parentGroup: BoardGroupBuildState | undefined;
    let isPreviousGroupPath = true;

    for (const { option, depth, keyColumn, fullEagleCountColumn } of groupColumns) {
      const key = row[keyColumn];
      let group = previousGroupPath[depth];

      if (!isPreviousGroupPath || group?.key !== key) {
        isPreviousGroupPath = false;
        group = addGroup(groups, parentGroup ? parentGroup.childIds : rootGroupIds, {
          parentId: parentGroup?.id ?? ROOT_GROUP_ID,
          depth,
          option,
          key,
          fullEagleCount: row[fullEagleCountColumn],
        });
        previousGroupPath[depth] = group;
      }

      group.eagleCount += 1;
      parentGroup = group;
    }

    (parentGroup ? parentGroup.eagleIds : ungroupedEagleIds).push(row.id);
  }

  return {
    total,
    limit: MAX_BOARD_RESULT_ITEMS,
    truncated: total > rows.length,
    eagleIds: ungroupedEagleIds,
    rootGroupIds,
    groups,
  };
};
