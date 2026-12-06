import { BoardResult } from '@herd/contract';

export interface BoardGroupRow {
  kind: 'group';
  rowId: string;
  groupId: string;
  depth: number;
  label: string | null;
  eagleCount: number;
  fullEagleCount: number;
  expanded: boolean;
}

export interface BoardEagleRow {
  kind: 'eagle';
  rowId: string;
  eagleId: string;
  depth: number;
}

export type BoardRow = BoardGroupRow | BoardEagleRow;

export function flattenBoardRows(
  boardId: string,
  result: BoardResult,
  expandedGroupIds: readonly string[],
): BoardRow[] {
  const rows: BoardRow[] = [];
  const expanded = new Set(expandedGroupIds);

  if (result.rootGroupIds.length === 0) {
    for (const eagleId of result.eagleIds) rows.push(eagleRow(boardId, '', eagleId, 0));
    return rows;
  }

  const visit = (groupId: string): void => {
    const group = result.groups[groupId];
    const isExpanded = expanded.has(groupId);
    rows.push({
      kind: 'group',
      rowId: `${boardId}/${groupId}`,
      groupId,
      depth: group.depth,
      label: group.key,
      eagleCount: group.eagleCount,
      fullEagleCount: group.fullEagleCount,
      expanded: isExpanded,
    });
    if (!isExpanded) {
      return;
    }
    for (const childId of group.childIds) visit(childId);
    for (const eagleId of group.eagleIds) rows.push(eagleRow(boardId, groupId, eagleId, group.depth + 1));
  };
  for (const groupId of result.rootGroupIds) visit(groupId);
  return rows;
}

function eagleRow(boardId: string, groupId: string, eagleId: string, depth: number): BoardRow {
  return { kind: 'eagle', rowId: `${boardId}/${groupId}#${eagleId}`, eagleId, depth };
}

export function eagleIdsInRange(rows: readonly BoardRow[], start: number, end: number): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(Math.max(0, start), Math.max(0, end))) {
    if (row.kind !== 'eagle' || seen.has(row.eagleId)) {
      continue;
    }
    seen.add(row.eagleId);
    ids.push(row.eagleId);
  }
  return ids;
}
