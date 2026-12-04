import type { BoardDelta, BoardGroupPatch, BoardListPatch } from '../models/board-delta';
import type { BoardGroup, BoardResult } from '../models/board-result';

/** A list patch naming more than this share of the new list is sent as the complete list. */
const MAX_PATCHED_SHARE = 0.25;

/**
 * The ids of `sequence` (distinct numbers) outside one longest increasing subsequence: the fewest elements to move so
 * that the rest keeps its relative order.
 */
const getIndexesOutsideLongestIncreasingRun = (sequence: readonly number[]): Set<number> => {
  const tailIndexes: number[] = [];
  const previousIndexes = new Array<number>(sequence.length);

  for (let index = 0; index < sequence.length; index += 1) {
    let low = 0;
    let high = tailIndexes.length;

    while (low < high) {
      const middle = (low + high) >>> 1;

      if (sequence[tailIndexes[middle]] < sequence[index]) low = middle + 1;
      else high = middle;
    }

    previousIndexes[index] = low > 0 ? tailIndexes[low - 1] : -1;
    tailIndexes[low] = index;
  }

  const outside = new Set<number>(sequence.keys());

  for (let index = tailIndexes[tailIndexes.length - 1] ?? -1; index >= 0; index = previousIndexes[index]) {
    outside.delete(index);
  }

  return outside;
};

/** Undefined when the lists are equal. */
export const diffIdLists = (
  previous: readonly string[],
  next: readonly string[],
): BoardListPatch | undefined => {
  // Incrementally maintained boards hand out the same array while a group's displayed ids are unchanged.
  if (previous === next) return undefined;

  let firstDifference = 0;
  const sharedLength = Math.min(previous.length, next.length);

  while (firstDifference < sharedLength && previous[firstDifference] === next[firstDifference])
    firstDifference += 1;
  if (firstDifference === previous.length && firstDifference === next.length) return undefined;

  const previousPositions = new Map<string, number>();
  previous.forEach((id, position) => previousPositions.set(id, position));
  const nextIds = new Set(next);
  const remove = previous.filter((id) => !nextIds.has(id));
  // Ids kept from the previous list, in their new order; those breaking the previous order moved.
  const keptIds = next.filter((id) => previousPositions.has(id));
  const moved = getIndexesOutsideLongestIncreasingRun(keptIds.map((id) => previousPositions.get(id)!));
  const movedIds = new Set<string>();

  for (const keptIndex of moved) movedIds.add(keptIds[keptIndex]);

  remove.push(...movedIds);

  const insert: [string, string | null][] = [];

  next.forEach((id, position) => {
    if (!previousPositions.has(id) || movedIds.has(id))
      insert.push([id, position ? next[position - 1] : null]);
  });

  if (remove.length + insert.length > next.length * MAX_PATCHED_SHARE) return { replace: [...next] };

  const patch: BoardListPatch = {};

  if (remove.length) patch.remove = remove;
  if (insert.length) patch.insert = insert;

  return patch;
};

export const applyIdListPatch = (
  ids: readonly string[],
  patch: BoardListPatch | undefined,
): readonly string[] => {
  if (!patch) return ids;
  if (patch.replace) return patch.replace;

  const removed = new Set(patch.remove);
  const patched = removed.size ? ids.filter((id) => !removed.has(id)) : [...ids];

  for (const [id, afterId] of patch.insert ?? []) {
    const position = afterId === null ? 0 : patched.indexOf(afterId) + 1;

    if (afterId !== null && !position)
      throw new Error(`Board delta inserts after an id that is not listed: ${afterId}`);
    patched.splice(position, 0, id);
  }

  return patched;
};

/** What turns `previous` into `next`; an empty object when they are equal. */
export const diffBoardResults = (previous: BoardResult, next: BoardResult): BoardDelta => {
  const delta: BoardDelta = {};

  if (previous.total !== next.total) delta.total = next.total;
  if (previous.truncated !== next.truncated) delta.truncated = next.truncated;

  const eagleIds = diffIdLists(previous.eagleIds, next.eagleIds);
  const rootGroupIds = diffIdLists(previous.rootGroupIds, next.rootGroupIds);

  if (eagleIds) delta.eagleIds = eagleIds;
  if (rootGroupIds) delta.rootGroupIds = rootGroupIds;

  const removedGroupIds = Object.keys(previous.groups).filter((groupId) => !(groupId in next.groups));

  if (removedGroupIds.length) delta.removedGroupIds = removedGroupIds;

  for (const [groupId, group] of Object.entries(next.groups)) {
    const previousGroup = previous.groups[groupId];

    if (!previousGroup) {
      (delta.addedGroups ??= []).push(group);
      continue;
    }

    const patch: BoardGroupPatch = {};
    const childIds = diffIdLists(previousGroup.childIds, group.childIds);
    const groupEagleIds = diffIdLists(previousGroup.eagleIds, group.eagleIds);

    if (previousGroup.eagleCount !== group.eagleCount) patch.eagleCount = group.eagleCount;
    if (previousGroup.fullEagleCount !== group.fullEagleCount) patch.fullEagleCount = group.fullEagleCount;
    if (childIds) patch.childIds = childIds;
    if (groupEagleIds) patch.eagleIds = groupEagleIds;
    if (Object.keys(patch).length) (delta.groups ??= {})[groupId] = patch;
  }

  return delta;
};

/** The result after `delta`; `result` is not modified, and unchanged groups and lists are shared with it. */
export const applyBoardDelta = (result: BoardResult, delta: BoardDelta): BoardResult => {
  const groups: Record<string, BoardGroup> = { ...result.groups };

  for (const groupId of delta.removedGroupIds ?? []) delete groups[groupId];
  for (const group of delta.addedGroups ?? []) groups[group.id] = group;

  for (const [groupId, patch] of Object.entries(delta.groups ?? {})) {
    const group = groups[groupId];

    if (!group) throw new Error(`Board delta changes a group that is not listed: ${groupId}`);

    groups[groupId] = {
      ...group,
      eagleCount: patch.eagleCount ?? group.eagleCount,
      fullEagleCount: patch.fullEagleCount ?? group.fullEagleCount,
      childIds: applyIdListPatch(group.childIds, patch.childIds),
      eagleIds: applyIdListPatch(group.eagleIds, patch.eagleIds),
    };
  }

  return {
    total: delta.total ?? result.total,
    limit: result.limit,
    truncated: delta.truncated ?? result.truncated,
    eagleIds: applyIdListPatch(result.eagleIds, delta.eagleIds),
    rootGroupIds: applyIdListPatch(result.rootGroupIds, delta.rootGroupIds),
    groups,
  };
};

/** Ids a delta names: a rough measure of its size, to prefer a snapshot when it is not smaller. */
export const countBoardDeltaIds = (delta: BoardDelta): number => {
  const countList = (patch?: BoardListPatch): number =>
    (patch?.remove?.length ?? 0) + (patch?.insert?.length ?? 0) + (patch?.replace?.length ?? 0);
  let count =
    countList(delta.eagleIds) + countList(delta.rootGroupIds) + (delta.removedGroupIds?.length ?? 0);

  for (const group of delta.addedGroups ?? []) count += 1 + group.childIds.length + group.eagleIds.length;
  for (const patch of Object.values(delta.groups ?? {}))
    count += 1 + countList(patch.childIds) + countList(patch.eagleIds);

  return count;
};
