// Applies a herd-board delta to a board result. A plain-JavaScript copy of applyBoardDelta in
// packages/contract/src/query/board-delta.utils.ts (k6 cannot import TypeScript); loadtest/test/board-delta.spec.mjs
// checks the two against each other.
function applyIdListPatch(ids, patch) {
  if (!patch) return ids;
  if (patch.replace) return patch.replace;
  const removed = new Set(patch.remove || []);
  const patched = removed.size ? ids.filter((id) => !removed.has(id)) : ids.slice();
  for (const [id, afterId] of patch.insert || []) {
    const position = afterId === null ? 0 : patched.indexOf(afterId) + 1;
    if (afterId !== null && !position) throw new Error(`delta inserts after an unlisted id: ${afterId}`);
    patched.splice(position, 0, id);
  }
  return patched;
}

export function applyBoardDelta(result, delta) {
  const groups = Object.assign({}, result.groups);
  for (const groupId of delta.removedGroupIds || []) delete groups[groupId];
  for (const group of delta.addedGroups || []) groups[group.id] = group;
  for (const groupId of Object.keys(delta.groups || {})) {
    const patch = delta.groups[groupId];
    const group = groups[groupId];
    if (!group) throw new Error(`delta changes an unlisted group: ${groupId}`);
    groups[groupId] = Object.assign({}, group, {
      eagleCount: patch.eagleCount === undefined ? group.eagleCount : patch.eagleCount,
      fullEagleCount: patch.fullEagleCount === undefined ? group.fullEagleCount : patch.fullEagleCount,
      childIds: applyIdListPatch(group.childIds, patch.childIds),
      eagleIds: applyIdListPatch(group.eagleIds, patch.eagleIds),
    });
  }
  return {
    total: delta.total === undefined ? result.total : delta.total,
    limit: result.limit,
    truncated: delta.truncated === undefined ? result.truncated : delta.truncated,
    eagleIds: applyIdListPatch(result.eagleIds, delta.eagleIds),
    rootGroupIds: applyIdListPatch(result.rootGroupIds, delta.rootGroupIds),
    groups,
  };
}
