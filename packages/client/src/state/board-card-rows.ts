import { BoardGroupRow, BoardRow } from './board-rows';

export type CardColumns = 1 | 2 | 3;

export interface BoardCardRow {
  kind: 'eagles';
  rowId: string;
  depth: number;
  eagleIds: readonly string[];
}

export type BoardCardVirtualRow = BoardGroupRow | BoardCardRow;

export function cardColumnsForWidth(innerWidth: number, minCardWidth: number, gap: number): CardColumns {
  const columns = Math.floor((innerWidth + gap) / (minCardWidth + gap));
  return columns >= 3 ? 3 : columns >= 2 ? 2 : 1;
}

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
