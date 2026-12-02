import type { BoardRow, BoardCardVirtualRow } from '@herd/client';

export type DisplayRow = BoardRow | BoardCardVirtualRow;

/** CSS dimensions and physical offsets share this owner; clientWidth already excludes the scrollbar gutter. */
export const BOARD_LAYOUT = {
  cardMinWidth: 220,
  cardGap: 12,
  horizontalPadding: 10,
  cardRowHeight: 172,
  compactRowHeight: 36,
} as const;

export type BoardFocusTarget =
  { kind: 'menu' } | { kind: 'viewport' } | { kind: 'row'; rowId: string; eagleId?: string };

export const rowEntityIds = (row: DisplayRow | undefined): readonly string[] =>
  row?.kind === 'eagle' ? [row.eagleId] : row?.kind === 'eagles' ? row.eagleIds : [];

/** Prefer the first visible entity, then its deepest surviving ancestor, then a safe top. */
export const anchoredRowIndex = (
  previous: readonly DisplayRow[],
  current: readonly DisplayRow[],
  oldIndex: number,
): number => {
  const oldRow = previous[oldIndex];
  const entityId = rowEntityIds(oldRow)[0];
  const direct = current.findIndex((row) =>
    entityId ? rowEntityIds(row).includes(entityId) : row.rowId === oldRow?.rowId,
  );
  if (direct >= 0) {
    return direct;
  }
  const ancestors: DisplayRow[] = [];
  for (const row of previous.slice(0, oldIndex + 1)) {
    if (row.kind === 'group') {
      ancestors.splice(row.depth);
      ancestors[row.depth] = row;
    }
  }
  for (const ancestor of ancestors.reverse()) {
    const index = current.findIndex((row) => row.rowId === ancestor.rowId);
    if (index >= 0) {
      return index;
    }
  }
  return 0;
};

/** Native controls keep editing, menu navigation and scroll ownership inside the active board. */
export const hasNativeKeyboardOwner = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="menu"],[data-native-scroll]',
  ) !== null;
