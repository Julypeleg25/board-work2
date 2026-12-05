/**
 * The columns of one board row sent to a client that builds its boards locally, in the order of the row's values:
 * the eagle id, then every column a sort or a grouping reads. Selection and filter columns are not sent: the service
 * decides which eagles belong to a board.
 */
export const BOARD_ROW_COLUMNS = [
  'eagle_id',
  'trail_step_number',
  'grove_rank',
  'moose_code',
  'reserve_rank',
  'latest_event_at',
  'trail_step',
  'tangle',
  'tangle_reason',
  'clan',
  'tether_status',
  'chosen_wolves_status',
  'fang',
  'hunt_status',
  'owl_call',
  'fox_name',
  'moose_meadow',
  'moose_bite_cause',
  'otter_name',
  'wolf_ids',
  'wolf_names',
  'hawk_ids',
  'hawk_names',
  'fox_boar_id',
  'boar_name',
  'hornet_trumpets',
  'elephant_call_signs',
] as const;

export type BoardRowColumn = (typeof BOARD_ROW_COLUMNS)[number];

/** Names of the selected wolves and hawks, which label their groups: `[id, name]` per selected row that exists. */
export interface BoardRowLabels {
  wolves?: [id: string, name: string][];
  hawks?: [id: string, name: string][];
}

/**
 * One message of a board rows stream. `rows` is JSON text: an array of rows, each an array of values in
 * `BOARD_ROW_COLUMNS` order.
 *
 * A snapshot is every member of the board, sent in chunks in the board's eagle order. The chunk with `reset` starts a
 * new membership (the client forgets the board's earlier members); the one with `complete` ends it. Afterwards
 * `changes` messages carry the changed eagles that are members now (`rows`) and the changed eagles that are not
 * (`removedIds`, to remove if present). A snapshot can start again at any time. A `changes` message with `labels`
 * replaces the board's labels.
 *
 * Rows of one eagle reach a client through each of its boards separately. `asOf` (a snapshot's rows) and `rowAsOf`
 * (one per row of `rows`) say how recent a row is, as a decimal number that only grows: a client that keeps one copy
 * of a row for all its boards keeps the row with the highest.
 */
export type BoardRowsEvent =
  | {
      kind: 'snapshot';
      boardId: string;
      sequence: number;
      reset: boolean;
      complete: boolean;
      total: number;
      rows: string;
      asOf: string;
      labels?: BoardRowLabels;
    }
  | {
      kind: 'changes';
      boardId: string;
      sequence: number;
      rows: string;
      rowAsOf: string[];
      removedIds: string[];
      labels?: BoardRowLabels;
    };
