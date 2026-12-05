// Client-side boards in plain memory: the rows the service sends, and per board the same incremental state the
// service's pods keep on the incremental-boards branch (membership with group path and sort position). Group keys
// and sort values are computed here from the row, mirroring the service's board statement.
import {
  COLUMN_INDEX, DEFAULT_SORT, NAME_LIST_GROUP_COLUMNS, PLAIN_GROUP_COLUMNS, SELECTED_LABEL_GROUPS, SORT_COLUMNS,
} from './board-columns.mjs';

const compareCodePoints = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const joinNames = (names) => (names?.length ? names.join(', ') || null : null);

/** Microseconds since the epoch of an ISO timestamp with up to six fraction digits, as the service's sort value. */
const toMicroseconds = (timestamp) => {
  if (timestamp === null) return null;
  const fraction = /\.(\d+)/.exec(timestamp)?.[1] ?? '';
  const wholeSeconds = Date.parse(timestamp.replace(/\.\d+/, ''));
  return wholeSeconds * 1000 + Number(fraction.padEnd(6, '0').slice(0, 6));
};

const buildGroupKeyReader = (option, selection, labels) => {
  const selected = SELECTED_LABEL_GROUPS[option];
  if (selected && selection[selected.selectionKey]?.length) {
    const namesById = new Map(labels?.[selected.labelKind] ?? []);
    const idsIndex = COLUMN_INDEX[selected.idsColumn];
    return (row) => {
      const names = new Set();
      for (const id of row[idsIndex] ?? []) if (namesById.has(id)) names.add(namesById.get(id));
      return names.size ? [...names].sort(compareCodePoints).join(', ') || null : null;
    };
  }
  if (NAME_LIST_GROUP_COLUMNS[option]) {
    const index = COLUMN_INDEX[NAME_LIST_GROUP_COLUMNS[option]];
    return (row) => joinNames(row[index]);
  }
  if (option === 'BOAR') {
    const selectedBoarIds = selection.boarIds?.length ? new Set(selection.boarIds) : undefined;
    const idIndex = COLUMN_INDEX.fox_boar_id;
    const nameIndex = COLUMN_INDEX.boar_name;
    return (row) => (!selectedBoarIds || selectedBoarIds.has(row[idIndex]) ? row[nameIndex] || null : null);
  }
  if (option === 'GROVE_RANK_FILTER') {
    const index = COLUMN_INDEX.grove_rank;
    return (row) => (row[index] === null ? null : String(row[index]));
  }
  const index = COLUMN_INDEX[PLAIN_GROUP_COLUMNS[option]];
  return (row) => row[index];
};

const buildSortValueReader = (sort) => {
  if (sort.field === 'EAGLE_ID') return () => null;
  const index = COLUMN_INDEX[SORT_COLUMNS[sort.field]];
  return sort.field === 'LATEST_EVENT_AT' ? (row) => toMicroseconds(row[index]) : (row) => row[index];
};

class MemoryBoard {
  constructor(query, IncrementalBoardState) {
    this.query = query;
    this.sort = query.sort ?? DEFAULT_SORT;
    this.state = new IncrementalBoardState(query.groupBy, this.sort);
    this.memberIds = new Set();
    this.setLabels(undefined);
  }

  setLabels(labels) {
    const readSortValue = buildSortValueReader(this.sort);
    const readGroupKeys = this.query.groupBy.map((option) => buildGroupKeyReader(option, this.query.selection, labels));
    this.toMember = (row) => [row[0], readSortValue(row), ...readGroupKeys.map((read) => read(row))];
  }
}

export class MemoryBoardStore {
  /** `IncrementalBoardState` is the service's class (packages/service/src/board/incremental). */
  constructor(IncrementalBoardState) {
    this.IncrementalBoardState = IncrementalBoardState;
    this.rows = new Map(); // eagle id -> { row, boards: number of open boards listing it }
    this.boards = new Map();
  }

  openBoard(boardId, query) {
    this.boards.set(boardId, new MemoryBoard(query, this.IncrementalBoardState));
  }

  /** Applies one message of the `boardRows` stream. */
  applyEvent(boardId, event) {
    const board = this.boards.get(boardId);
    const rows = JSON.parse(event.rows);
    if (event.kind === 'snapshot' && event.reset) {
      for (const eagleId of board.memberIds) this.release(eagleId);
      board.memberIds.clear();
      board.state.replaceAll([]);
      board.setLabels(event.labels);
    } else if (event.labels) {
      // A selected wolf or hawk was renamed: every member's group keys are read again from its row.
      board.setLabels(event.labels);
      board.state.replaceAll([...board.memberIds].map((eagleId) => board.toMember(this.rows.get(eagleId).row)));
    }
    const changedIds = [];
    const members = [];
    for (const [index, row] of rows.entries()) {
      const eagleId = row[0];
      const asOf = BigInt(event.rowAsOf?.[index] ?? event.asOf ?? 0);
      const held = this.rows.get(eagleId);
      const isNewMember = !board.memberIds.has(eagleId);
      // One copy of a row for every board: the most recent one any board's stream has sent.
      if (!held) this.rows.set(eagleId, { row, asOf, boards: 0 });
      else if (held.asOf <= asOf) Object.assign(held, { row, asOf });
      if (isNewMember) {
        board.memberIds.add(eagleId);
        this.rows.get(eagleId).boards += 1;
      }
      changedIds.push(eagleId);
      members.push(board.toMember(row));
    }
    for (const eagleId of event.removedIds ?? []) {
      if (!board.memberIds.delete(eagleId)) continue;
      this.release(eagleId);
      changedIds.push(eagleId);
    }
    if (changedIds.length) board.state.applyChanges(changedIds, members);
  }

  /** The complete board result, as the service sends it on the `board` stream. */
  readBoard(boardId, limit) {
    return this.boards.get(boardId).state.buildResult(limit);
  }

  release(eagleId) {
    const held = this.rows.get(eagleId);
    if (held && (held.boards -= 1) <= 0) this.rows.delete(eagleId);
  }
}
