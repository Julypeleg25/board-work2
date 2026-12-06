import { ROOT_GROUP_ID, type BoardResult, type GroupOption } from '@herd/contract';
import type { BoardGroupBuildState, BuildBoardTreeInput } from './board-query.types';
import { getFullGroupCountColumnName, getGroupKeyColumnName } from './board-query.utils';

type GroupsById = Record<string, BoardGroupBuildState>;

const NULL_GROUP_VALUE = '~';
const ENCODED_TILDE = '%7E';

/** A group's id is its path from the root: `OPTION=value/OPTION=value`, with `~` standing for a null value. */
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

/**
 * Builds the group tree directly from the board statement's rows, which arrive in board order: group paths in their
 * ranked traversal order (sibling keys compared bytewise in the database, a null key before a literal 'null'), then
 * the eagle sort within each leaf. Groups are therefore listed among their siblings in final order when their first
 * row arrives, and are not sorted again here. Each row adds one eagle to every group on its path, so `eagleCount`
 * counts displayed eagles and `fullEagleCount` comes from the database. Consecutive rows usually share their path: a
 * level whose key and ancestors equal the previous row's reuses that group without building its id again.
 */
export const buildBoardTree = ({ total, limit, groupBy, rows }: BuildBoardTreeInput): BoardResult => {
  const groupColumns = groupBy.map((option, depth) => ({
    option,
    depth,
    keyColumn: getGroupKeyColumnName(depth),
    fullEagleCountColumn: getFullGroupCountColumnName(depth),
  }));
  const groups: GroupsById = {};
  const rootGroupIds: string[] = [];
  const ungroupedEagleIds: string[] = [];
  // The previous row's group at each depth.
  const previousGroupPath: BoardGroupBuildState[] = [];

  for (const row of rows) {
    let parentGroup: BoardGroupBuildState | undefined;
    let isPreviousGroupPath = true;

    for (const { option, depth, keyColumn, fullEagleCountColumn } of groupColumns) {
      const key = row[keyColumn];
      let group = previousGroupPath[depth];

      if (!isPreviousGroupPath || group?.key !== key) {
        isPreviousGroupPath = false;
        group = getOrAddGroup(groups, parentGroup ? parentGroup.childIds : rootGroupIds, {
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
    limit,
    truncated: total > rows.length,
    eagleIds: ungroupedEagleIds,
    rootGroupIds,
    groups,
  };
};

/** The group with this path, created on first use and listed once among its siblings. */
const getOrAddGroup = (
  groups: GroupsById,
  siblingGroupIds: string[],
  groupLevel: Pick<BoardGroupBuildState, 'parentId' | 'depth' | 'option' | 'key' | 'fullEagleCount'>,
): BoardGroupBuildState => {
  const groupId = buildChildGroupId(groupLevel.parentId, groupLevel.option, groupLevel.key);
  const existingGroup = groups[groupId];

  if (existingGroup) return existingGroup;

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
