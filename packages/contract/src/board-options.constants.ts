/** Board vocabulary shared by the service and its clients: group, sort and request-context options. */

/** The herd group-by options. */
export const GroupOption = {
  TRAIL_STEP: 'TRAIL_STEP',
  GROVE_RANK_FILTER: 'GROVE_RANK_FILTER',
  TANGLE: 'TANGLE',
  TANGLE_REASON: 'TANGLE_REASON',
  CLAN: 'CLAN',
  TETHER_STATUS: 'TETHER_STATUS',
  CHOSEN_WOLVES_STATUS: 'CHOSEN_WOLVES_STATUS',
  HORNET: 'HORNET',
  FANG: 'FANG',
  OWL_CALL: 'OWL_CALL',
  FOX_NAME: 'FOX_NAME',
  MOOSE_MEADOW: 'MOOSE_MEADOW',
  OTTER_NAME: 'OTTER_NAME',
  BITE_CAUSE: 'BITE_CAUSE',
  HUNT_STATUS: 'HUNT_STATUS',
  HAWK: 'HAWK',
  ELEPHANT_IDS: 'ELEPHANT_IDS',
  BOAR: 'BOAR',
  WOLF: 'WOLF',
} as const;
export type GroupOption = (typeof GroupOption)[keyof typeof GroupOption];

/**
 * The Herd board's sort options, plus `EAGLE_ID`: the Herd board's order when the board sets none (`eagle.id`, compared
 * as text). Every order is completed with the eagle id, so ties are deterministic.
 */
export const SortOption = {
  EAGLE_ID: 'EAGLE_ID',
  TRAIL_STEP: 'TRAIL_STEP',
  GROVE_RANK: 'GROVE_RANK',
  MOOSE_CODE: 'MOOSE_CODE',
  RESERVE_RANK: 'RESERVE_RANK',
  LATEST_EVENT_AT: 'LATEST_EVENT_AT',
} as const;
export type SortOption = (typeof SortOption)[keyof typeof SortOption];

export const SortDirection = { ASC: 'ASC', DESC: 'DESC' } as const;
export type SortDirection = (typeof SortDirection)[keyof typeof SortDirection];

export const HerdEnvironment = { LIVE: 'LIVE', PRACTICE: 'PRACTICE', SANDBOX: 'SANDBOX', LOCAL: 'LOCAL' } as const;
/** Herd request mode; it does not imply an additional SQL dataset predicate. */
export const HerdMode = {
  ACTIVE: 'ACTIVE',
  FLIGHT_PRACTICE: 'FLIGHT_PRACTICE',
  GROUND_PRACTICE: 'GROUND_PRACTICE',
  RANGING: 'RANGING',
  LEARNING: 'LEARNING',
} as const;
export type HerdEnvironment =
  (typeof HerdEnvironment)[keyof typeof HerdEnvironment] | (typeof HerdMode)[keyof typeof HerdMode];
