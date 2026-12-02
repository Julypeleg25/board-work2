import { BoardGroupRow, BoardRow } from './board-rows';

export type CardColumns = 1 | 2 | 3;

export interface BoardCardRow {
  kind: 'eagles';
  /** The first source row's stable key; use eagle ID to restore an anchor after repacking. */
  rowId: string;
  depth: number;
  eagleIds: readonly string[];
}

export type BoardCardVirtualRow = BoardGroupRow | BoardCardRow;

/** Pure layout only. The caller supplies measured inner width and agreed card width/gap. */
export function cardColumnsForWidth(innerWidth: number, minCardWidth: number, gap: number): CardColumns {
  if (
    !Number.isFinite(innerWidth) ||
    innerWidth < 0 ||
    !Number.isFinite(minCardWidth) ||
    minCardWidth <= 0 ||
    !Number.isFinite(gap) ||
    gap < 0
  ) {
    throw new RangeError('Card layout dimensions must be finite and nonnegative, with positive card width');
  }
  const columns = Math.floor((innerWidth + gap) / (minCardWidth + gap));
  return columns >= 3 ? 3 : columns >= 2 ? 2 : 1;
}

/** Pack ordered visible tree rows; headers always flush the current leaf's partial row. */
export function packBoardCardRows(rows: readonly BoardRow[], columns: CardColumns): BoardCardVirtualRow[] {
  const packed: BoardCardVirtualRow[] = [];
  let current: BoardCardRow | undefined;
  for (const row of rows) {
    if (row.kind === 'group') {
      current = undefined;
      packed.push(row);
    } else {
      if (!current || current.eagleIds.length === columns || current.depth !== row.depth) {
        current = { kind: 'eagles', rowId: row.rowId, depth: row.depth, eagleIds: [row.eagleId] };
        packed.push(current);
      } else {
        current.eagleIds = [...current.eagleIds, row.eagleId];
      }
    }
  }
  return packed;
}

/** IDs of mounted physical rows, independent of card column count; no query or viewport side effect. */
export function cardEagleIdsInRange(
  rows: readonly BoardCardVirtualRow[],
  start: number,
  end: number,
): string[] {
  const ids = new Set<string>();
  for (const row of rows.slice(Math.max(0, start), Math.max(0, end))) {
    if (row.kind === 'eagles') {
      for (const id of row.eagleIds) ids.add(id);
    }
  }
  return [...ids];
}

/** Resolve an existing eagle anchor after resize; -1 lets the host choose its focus/scroll fallback. */
export function cardRowForEagle(rows: readonly BoardCardVirtualRow[], eagleId: string): number {
  return rows.findIndex((row) => row.kind === 'eagles' && row.eagleIds.includes(eagleId));
}
