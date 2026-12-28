import { TOP_LEVEL_GROUP_PARENT_ID, type BoardResult, type GroupOption } from '@herd/models';
import type {
  MutableBoardGroup,
  BoardGroupLevel,
  BoardGroupsById,
  BoardRowsResult,
} from './board-query.types';
import { getFullGroupCountColumnName, getGroupKeyColumnName } from './board-query.utils';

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

  return parentGroupId === TOP_LEVEL_GROUP_PARENT_ID ? groupSegment : `${parentGroupId}/${groupSegment}`;
};

const addGroup = (
  groups: BoardGroupsById,
  siblingGroupIds: string[],
  groupLevel: BoardGroupLevel,
): MutableBoardGroup => {
  const groupId = buildChildGroupId(groupLevel.parentId, groupLevel.option, groupLevel.key);
  const newGroup: MutableBoardGroup = {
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
  const groups: BoardGroupsById = {};
  const rootGroupIds: string[] = [];
  const ungroupedEagleIds: string[] = [];
  const previousGroupPath: MutableBoardGroup[] = [];

  for (const row of rows) {
    let parentGroup: MutableBoardGroup | undefined;
    let isPreviousGroupPath = true;

    for (const { option, depth, keyColumn, fullEagleCountColumn } of groupColumns) {
      const key = row[keyColumn];
      let group = previousGroupPath[depth];

      if (!isPreviousGroupPath || group?.key !== key) {
        isPreviousGroupPath = false;
        group = addGroup(groups, parentGroup ? parentGroup.childIds : rootGroupIds, {
          parentId: parentGroup?.id ?? TOP_LEVEL_GROUP_PARENT_ID,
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
    limitedCount: rows.length,
    eagleIds: ungroupedEagleIds,
    rootGroupIds,
    groups,
  };
};
