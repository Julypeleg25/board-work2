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

export const HerdEnvironment = {
  LIVE: 'LIVE',
  PRACTICE: 'PRACTICE',
  SANDBOX: 'SANDBOX',
  LOCAL: 'LOCAL',
} as const;
export const HerdMode = {
  ACTIVE: 'ACTIVE',
  FLIGHT_PRACTICE: 'FLIGHT_PRACTICE',
  GROUND_PRACTICE: 'GROUND_PRACTICE',
  RANGING: 'RANGING',
  LEARNING: 'LEARNING',
} as const;
export type HerdEnvironment =
  (typeof HerdEnvironment)[keyof typeof HerdEnvironment] | (typeof HerdMode)[keyof typeof HerdMode];
