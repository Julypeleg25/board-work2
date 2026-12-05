// What a client needs to know about the rows of the `boardRows` stream. The column order is the contract's
// BOARD_ROW_COLUMNS; the grouping and sort rules mirror the service's board statement
// (packages/service/src/board/query/board-grouping.sql.ts), which stays the reference.
export const COLUMNS = [
  'eagle_id', 'trail_step_number', 'grove_rank', 'moose_code', 'reserve_rank', 'latest_event_at', 'trail_step',
  'tangle', 'tangle_reason', 'clan', 'tether_status', 'chosen_wolves_status', 'fang', 'hunt_status', 'owl_call',
  'fox_name', 'moose_meadow', 'moose_bite_cause', 'otter_name', 'wolf_ids', 'wolf_names', 'hawk_ids', 'hawk_names',
  'fox_boar_id', 'boar_name', 'hornet_trumpets', 'elephant_call_signs',
];
export const COLUMN_INDEX = Object.fromEntries(COLUMNS.map((column, index) => [column, index]));
export const COLUMN_TYPES = {
  grove_rank: 'integer', reserve_rank: 'integer', latest_event_at: 'timestamptz', wolf_ids: 'text[]',
  wolf_names: 'text[]', hawk_ids: 'text[]', hawk_names: 'text[]', hornet_trumpets: 'text[]',
  elephant_call_signs: 'text[]',
};
export const SORT_COLUMNS = {
  EAGLE_ID: 'eagle_id', TRAIL_STEP: 'trail_step_number', GROVE_RANK: 'grove_rank', MOOSE_CODE: 'moose_code',
  RESERVE_RANK: 'reserve_rank', LATEST_EVENT_AT: 'latest_event_at',
};
/** Groupings whose key is one column as it is. */
export const PLAIN_GROUP_COLUMNS = {
  TRAIL_STEP: 'trail_step', TANGLE: 'tangle', TANGLE_REASON: 'tangle_reason', CLAN: 'clan',
  TETHER_STATUS: 'tether_status', CHOSEN_WOLVES_STATUS: 'chosen_wolves_status', FANG: 'fang',
  HUNT_STATUS: 'hunt_status', OWL_CALL: 'owl_call', FOX_NAME: 'fox_name', MOOSE_MEADOW: 'moose_meadow',
  BITE_CAUSE: 'moose_bite_cause', OTTER_NAME: 'otter_name',
};
/** Groupings whose key is a stored names array joined with ', '. */
export const NAME_LIST_GROUP_COLUMNS = {
  WOLF: 'wolf_names', HAWK: 'hawk_names', HORNET: 'hornet_trumpets', ELEPHANT_IDS: 'elephant_call_signs',
};
/** Groupings by selected wolves/hawks read the names of the selected rows among the eagle's ids. */
export const SELECTED_LABEL_GROUPS = {
  WOLF: { idsColumn: 'wolf_ids', selectionKey: 'wolfIds', labelKind: 'wolves' },
  HAWK: { idsColumn: 'hawk_ids', selectionKey: 'hawkIds', labelKind: 'hawks' },
};
export const DEFAULT_SORT = { field: 'EAGLE_ID', direction: 'ASC' };
